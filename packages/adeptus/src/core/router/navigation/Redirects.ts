import { Boolean as Bool, Context, Effect, Layer, Match as Matching, MutableRef, Option, Result } from "effect"
import type { NavigationId } from "../../Ids"
import { changesFragment, Navigation } from "../../Navigation"
import type { Decision, NavigationRequest } from "../../Navigation"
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

/** How a guard's or a load's redirect leads elsewhere. */
export interface Redirects {
  /** The decision that leads a navigation on to `to`, its `redirects`-th redirect in a
   * row (this one counted). */
  readonly follow: (request: NavigationRequest, id: NavigationId, redirects: number, to: URL) => Effect.Effect<Decision>
  /** Where a guard or loader led the document's first screen instead, if one did: read
   * synchronously by `router.redirected()`, so a cell, written only inside an effect. */
  readonly firstRedirect: () => Option.Option<string>
}

export const make = Effect.fnUntraced(function*() {
  const { claims, server: render } = yield* EngineConfig
  /** Where a guard or loader led the document's first screen instead, if one did: read
   * synchronously by `router.redirected()`, so a cell, written only inside an effect. */
  const firstRedirect = MutableRef.make(Option.none<string>())
  const moves = yield* HistoryMoves
  const underway = yield* NavigationsUnderway
  const { redirect, settle, abortAttempt, breakOperation } = yield* NavigationOperations
  const backend = yield* Navigation

  /** `redirects` counts this one. */
  const follow = (request: NavigationRequest, id: NavigationId, redirects: number, to: URL): Effect.Effect<Decision> =>
    Effect.gen(function*() {
      const first = request.initial === true
      // SSR returns Location. A second navigation would run a different branch
      // with the first request's services and transport permissions.
      const server = first && Option.isSome(render)
      if (first) yield* Effect.sync(() => MutableRef.set(firstRedirect, Option.some(server ? to.href : address(to))))
      // The navigation that asked is told once, when the redirect's is drawn.
      yield* redirect(request.info, address(to), redirects)
      // A link (the URL has not moved) goes on to the target, leaving no entry of the
      // guarded address; Back, a reload or the first screen (it moved) replace it.
      const history = Bool.match(request.deferred && !request.info.afterAction, { onTrue: () => "push" as const, onFalse: () => "replace" as const })
      const info = { ...request.info, key: Option.getOrNull(request.key), redirects }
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
        again: server ? Effect.void : Effect.andThen(Effect.yieldNow, redirecting).pipe(Effect.onError((cause) => breakOperation(info, cause)), Effect.ignoreCause),
      }
    })
  return Redirecting.of({ follow, firstRedirect: () => MutableRef.get(firstRedirect) })
})

/** How a guard's redirect leads elsewhere. */
export class Redirecting extends Context.Service<Redirecting, Redirects>()("adeptus/router/Redirecting") {}

export const layer = Layer.effect(Redirecting, make())
