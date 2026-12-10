import { Boolean as Bool, Context, Effect, Layer, Match as Matching, MutableRef, Option, Result } from "effect"
import type { NavigationId } from "../../Ids"
import { changesFragment, Navigation } from "../../../navigation/Navigation"
import type { Decision, NavigationRequest } from "../../../navigation/Navigation"
import { address } from "../reads/Addresses"
import { EngineConfig } from "../Config"
import { HistoryMoves } from "./Moves"
import { NavigationsUnderway } from "./Underway"
import { NavigationOperations } from "./Operations"

// A guard, or a load, led elsewhere: the router says where, and the history carries it
// out. What the router gives it is the way every history has: the navigation there,
// made anew once the decision that met it has ended.

/** How many redirects in a row a navigation follows before it is a failure. */
export const MAX_REDIRECTS = 5

export const make = Effect.fnUntraced(function*() {
  const { claims } = yield* EngineConfig
  const { cell: firstRedirect } = yield* FirstRedirect
  const moves = yield* HistoryMoves
  const underway = yield* NavigationsUnderway
  const { redirect, settle, abortAttempt, breakOperation } = yield* NavigationOperations
  const backend = yield* Navigation

  /** `redirects` counts this one. */
  return (request: NavigationRequest, id: NavigationId, redirects: number, to: URL): Effect.Effect<Decision> =>
    Effect.gen(function*() {
      const first = request.initial === true
      MutableRef.update(firstRedirect, (before) => Option.orElse(Option.liftPredicate(address(to), () => first), () => before))
      // The navigation that asked is told once, when the redirect's is drawn.
      yield* redirect(request.info, address(to), redirects)
      // A link (the URL has not moved) goes on to the target, leaving no entry of the
      // guarded address; Back, a reload or the first screen (it moved) replace it.
      const history = Bool.match(request.deferred, { onTrue: () => "push" as const, onFalse: () => "replace" as const })
      const info = { token: request.info.token, key: Option.getOrNull(request.key), redirects }
      const redirecting = Effect.suspend(() =>
        Matching.value({ newer: !underway.isNewest(id), fragment: changesFragment(backend.currentUrl(), to) }).pipe(
          Matching.when({ newer: true }, () => abortAttempt(info, address(to))),
          Matching.when({ fragment: true }, () =>
            Effect.flatMap(Effect.result(moves.navigateFragment(to, history)), (outcome) => settle(info, outcome))),
          Matching.orElse(() =>
            Effect.andThen(
              Effect.sync(() => moves.navigateBackend(to, history, info)),
              // Not the router's: the browser loads it as a document.
              Effect.when(settle(info, Result.succeed({ _tag: "DocumentLoad", href: address(to) })), Effect.sync(() => !claims(to))),
            )
          ),
        )
      )
      return {
        _tag: "Redirect",
        to,
        info,
        // Not inside the decision: the history starts the redirect's own decision,
        // which would otherwise stop this one.
        again: Effect.andThen(Effect.yieldNow, redirecting).pipe(Effect.onError((cause) => breakOperation(info, cause)), Effect.ignoreCause),
      }
    })
})

export type Redirects = Effect.Success<ReturnType<typeof make>>

/** Where a guard led the document's first screen instead, if one did. */
export class FirstRedirect extends Context.Service<FirstRedirect, {
  readonly cell: MutableRef.MutableRef<Option.Option<string>>
}>()("effect-router/router/FirstRedirect") {}

export const firstLayer = Layer.sync(FirstRedirect, () => ({ cell: MutableRef.make(Option.none<string>()) }))

/** How a guard's redirect leads elsewhere. */
export class Redirecting extends Context.Service<Redirecting, Redirects>()("effect-router/router/Redirecting") {}

export const layer = Layer.effect(Redirecting, make())
