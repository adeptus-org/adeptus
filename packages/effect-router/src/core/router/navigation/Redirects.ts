import { Boolean as Bool, Effect, Match as Matching, MutableRef, Option, Result, Scope } from "effect"
import type { NavigationId } from "../../Ids"
import { changesFragment, Navigation } from "../../../navigation/Navigation"
import type { Decision, NavigationRequest } from "../../../navigation/Navigation"
import { address } from "../reads/Addresses"
import type { Moves } from "./Moves"
import type { Operations } from "./Operations"
import type { Underway } from "./Underway"

// A guard led elsewhere: the decision that met it ends, and the navigation there
// starts once it has ended.

/** How many redirects in a row a navigation follows before it is a failure. */
export const MAX_REDIRECTS = 5

const cancel: Decision = { _tag: "Cancel" }

export const make = Effect.fnUntraced(function*(deps: {
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  readonly claims: (url: URL) => boolean
  /** Where a guard led the document's first screen instead, if one did. */
  readonly firstRedirect: MutableRef.MutableRef<Option.Option<string>>
  readonly operations: Pick<Operations, "redirect" | "settle" | "abortAttempt" | "breakOperation">
  readonly moves: Moves
  readonly underway: Pick<Underway, "isNewest">
}) {
  const backend = yield* Navigation
  const scope = yield* Scope.Scope
  const { redirect, settle, abortAttempt, breakOperation } = deps.operations

  /** Not inside the decision: the history starts the redirect's own decision, which
   * would otherwise stop this one. `redirects` counts this one. */
  return (request: NavigationRequest, id: NavigationId, redirects: number, to: URL): Effect.Effect<Decision> =>
    Effect.gen(function*() {
      const first = request.initial === true
      MutableRef.update(deps.firstRedirect, (before) => Option.orElse(Option.liftPredicate(address(to), () => first), () => before))
      // The navigation that asked is told once, when the redirect's is drawn.
      yield* redirect(request.info, address(to), redirects)
      // A link (the URL has not moved) goes on to the target, leaving no entry of the
      // guarded address; Back, a reload or the first screen (it moved) replace it.
      const history = Bool.match(request.deferred, { onTrue: () => "push" as const, onFalse: () => "replace" as const })
      const info = { token: request.info.token, key: Option.getOrNull(request.key), redirects }
      const redirecting = Effect.suspend(() =>
        Matching.value({ newer: !deps.underway.isNewest(id), fragment: changesFragment(backend.currentUrl(), to) }).pipe(
          Matching.when({ newer: true }, () => abortAttempt(info, address(to))),
          Matching.when({ fragment: true }, () =>
            Effect.flatMap(Effect.result(deps.moves.navigateFragment(to, history)), (outcome) => settle(info, outcome))),
          Matching.orElse(() =>
            Effect.andThen(
              Effect.sync(() => deps.moves.navigateBackend(to, history, info)),
              // Not the router's: the browser loads it as a document.
              Effect.when(settle(info, Result.succeed({ _tag: "DocumentLoad", href: address(to) })), Effect.sync(() => !deps.claims(to))),
            )
          ),
        )
      )
      yield* Effect.forkIn(
        Effect.andThen(Effect.yieldNow, redirecting).pipe(Effect.onError((cause) => breakOperation(info, cause))),
        scope,
      )
      return cancel
    })
})

export type Redirects = Effect.Success<ReturnType<typeof make>>
