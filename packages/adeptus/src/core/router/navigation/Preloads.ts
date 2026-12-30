import { Context, Deferred, Effect, Exit, Match as Matching, Option, Scope } from "effect"
import { matchChain } from "../../route/Route"
import { Visit } from "../../loads/Producers"
import { MatchIds } from "../screen/Matches"
import type { FoundChain } from "../screen/State"
import { EngineConfig } from "../Config"
import { KeyReads } from "../reads/Loads"
import { ScreenDrawing } from "../screen/Drawing"
import { BranchAccess } from "../session/Branches"
import { Lifetimes, owned } from "../session/Generations"
import type { Found } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// What warms an address before anyone navigates there: its guards, its data read
// through the store, and its views' code, without a screen or the history moving.

/** Warms the destination of an address, as a navigation there would read it. */
export class Preloads
  extends /*#__PURE__*/ Context.Service<
    Preloads,
    {
      /**
       * Runs the address's guards and reads its layouts' and its page's data through the
       * store, as a navigation would (a fresh entry is answered by the cache, a load in
       * flight is joined), and gets its views' code ready. Nothing is drawn and the
       * history does not move. An address that is not the router's, that no route
       * matches, or whose guards refuse or redirect is not warmed; a load that fails is
       * the navigation's to tell. Interrupting it stops waiting: what it started goes on
       * for the store's grace period, which a navigation there soon after joins.
       */
      readonly preload: (url: URL) => Effect.Effect<void>
    }
  >()("adeptus/router/Preloads") {}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { routes, claims, server } = yield* EngineConfig
  const { openBranch } = yield* BranchAccess
  const { read } = yield* KeyReads
  const { prepare } = yield* ScreenDrawing
  const { generation } = yield* Lifetimes
  const { identify } = yield* MatchIds

  /** The levels of a branch whose guards let it open: their data and their views. */
  const warm = (url: URL, layouts: ReadonlyArray<Found>, page: Found) =>
    Effect.gen(function* () {
      const owner = generation()
      const attempt = yield* Scope.fork(owner.scope, "sequential")
      const branch = [...layouts, page]
      const warmed = Effect.andThen(
        Deferred.await(owner.ready),
        Effect.gen(function* () {
          const outcome = yield* openBranch(branch, url, attempt, false)
          if (outcome._tag !== "Open") return
          yield* Effect.all(
            [
              Effect.forEach(branch, (at) => Effect.ignore(read(at, url, Option.none(), false, { preload: true })), {
                concurrency: "unbounded",
                discard: true,
              }),
              Effect.ignore(prepare({ routeIds: branch.map((at) => at.route.id), state: "ready" })),
            ],
            { concurrency: "unbounded", discard: true },
          )
        }),
      )
      yield* owned(owner.scope, warmed).pipe(Effect.ensuring(Scope.close(attempt, Exit.void)))
    })

  const ofChain = (url: URL, chain: FoundChain) =>
    Matching.valueTags(chain.page, {
      Invalid: () => Effect.void,
      Decoded: (page) => warm(url, chain.layouts, page),
    })

  const preload = (url: URL): Effect.Effect<void> =>
    Effect.suspend(() => {
      // A server renders the address it was asked for, and nothing more.
      if (Option.isSome(server) || !claims(url)) return Effect.void
      return Effect.flatMap(
        Effect.map(matchChain(routes, url), Option.map(identify)),
        Option.match({
          onNone: () => Effect.void,
          onSome: (chain) => ofChain(url, chain),
        }),
      )
    }).pipe(
      // The click it was for may retry a load this one waits for.
      Effect.provideService(Visit, { replaces: Number.NEGATIVE_INFINITY }),
      Effect.withSpan("Router.preload", { attributes: { "router.href": url.pathname + url.search } }),
    )

  return Preloads.of({ preload })
})

/** Preloads for this router: built with the navigations, whose capabilities it shares. */
export const piece = /*#__PURE__*/ Wiring.piece(Preloads, make())
