import { Cause, Deferred, Effect, MutableHashMap, MutableRef, Option, Result } from "effect"
import { NavigationAborted } from "../errors"
import type { RouterInfo } from "../../navigation/Navigation"
import type { Committed, DocumentLoad, OriginErrorData } from "./State"

/** What `router.navigate` waits for, by the token it sends with its navigation. */
export interface Operation {
  readonly token: string
  readonly deferred: Deferred.Deferred<Committed | DocumentLoad, NavigationAborted | OriginErrorData>
  /** Where it leads now, and by how many redirects: a guard's redirect moves both. */
  readonly href: string
  readonly attempt: number
}

/** The navigations someone waits for, told how each ended. Those still waiting when
 * the router stops are told they were aborted. */
export const make = Effect.fnUntraced(function*() {
  const tokens = MutableHashMap.empty<string, Operation>()
  yield* Effect.addFinalizer(() => Effect.forEach(MutableHashMap.values(tokens), (operation) =>
    Deferred.fail(operation.deferred, new NavigationAborted({ href: operation.href })), { discard: true }))
  const tokenCount = MutableRef.make(0)
  /** The navigation `router.navigate` waits for, if this is still its attempt: one
   * a redirect has since replaced speaks for it no more. */
  const operationOf = (info: RouterInfo): Option.Option<Operation> =>
    Option.filter(
      Option.flatMap(Option.fromUndefinedOr(info.token), (token) => MutableHashMap.get(tokens, token)),
      (operation) => operation.attempt === (info.redirects ?? 0),
    )
  const settle = Effect.fn("Router.settle")(function*(
    info: RouterInfo,
    outcome: Result.Result<Committed | DocumentLoad, NavigationAborted | OriginErrorData>,
  ) {
    yield* Option.match(operationOf(info), {
      onNone: () => Effect.void,
      onSome: (operation) =>
        Result.match(outcome, {
          onSuccess: (told) => Deferred.succeed(operation.deferred, told),
          onFailure: (error) => Deferred.fail(operation.deferred, error),
        }),
    })
  })
  /** Tells whoever waits for a navigation that the router itself broke on it. */
  const breakOperation = (info: RouterInfo, cause: Cause.Cause<never>) =>
    Option.match(operationOf(info), {
      onNone: () => Effect.void,
      onSome: (operation) => Effect.asVoid(Deferred.failCause(operation.deferred, cause)),
    })
  const abortAttempt = (info: RouterInfo, href: string) =>
    settle(info, Result.fail(new NavigationAborted({ href })))
  return { tokens, tokenCount, operationOf, settle, breakOperation, abortAttempt }
})

export type Operations = Effect.Success<ReturnType<typeof make>>
