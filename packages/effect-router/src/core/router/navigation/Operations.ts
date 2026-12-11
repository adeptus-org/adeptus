import { Cause, Context, Deferred, Effect, FiberSet, Layer, MutableHashMap, MutableRef, Option, Result } from "effect"
import { detached } from "../../effect/services"
import { NavigationAborted } from "../../errors"
import type { RouterInfo } from "../../Navigation"
import type { Committed, DocumentLoad, FailedNavigationState } from "../screen/State"

/** What `router.navigate` waits for, by the token it sends with its navigation. */
export interface Operation {
  readonly token: string
  readonly deferred: Deferred.Deferred<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>
  /** Where it leads now, and by how many redirects: a guard's redirect moves both. */
  readonly href: string
  readonly attempt: number
}

/** The navigations someone waits for (`router.navigate`), told how each ended: the
 * whole protocol of one, from its start to its answer, through its redirects. Those
 * still waiting when the router stops are told they were aborted. */
export const make = Effect.fnUntraced(function*() {
  const tokens = MutableHashMap.empty<string, Operation>()
  /** Work started from history/renderer callbacks, detached from the caller's span and ended with the router. */
  const fork = yield* detached(FiberSet.makeRuntime<never>())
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
  /** Starts a navigation by the token it is given, and waits for how it ends; it is
   * forgotten when the waiting ends, however it ends. */
  const awaitOperation = (href: string, start: (token: string) => void) =>
    Effect.gen(function*() {
      const token = `navigation:${MutableRef.incrementAndGet(tokenCount)}`
      const deferred = yield* Deferred.make<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>()
      MutableHashMap.set(tokens, token, { token, deferred, href, attempt: 0 })
      return yield* Effect.suspend(() => {
        start(token)
        return Deferred.await(deferred)
      }).pipe(Effect.ensuring(Effect.sync(() => MutableHashMap.remove(tokens, token))))
    })
  /** A guard of this attempt led elsewhere: the one waiting is told by the next attempt,
   * to `href`, and this one speaks for it no more. */
  const redirect = (info: RouterInfo, href: string, attempt: number) =>
    Effect.sync(() => {
      for (const operation of Option.toArray(operationOf(info))) {
        MutableHashMap.set(tokens, operation.token, { ...operation, attempt, href })
      }
    })
  const settle = Effect.fn("Router.settle")(function*(
    info: RouterInfo,
    outcome: Result.Result<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>,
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
  return { fork, awaitOperation, redirect, settle, breakOperation, abortAttempt }
})

export type Operations = Effect.Success<ReturnType<typeof make>>

/** The operations that wait for a navigation's outcome: whoever asked is told how it ended. */
export class NavigationOperations extends Context.Service<NavigationOperations, Operations>()("effect-router/router/NavigationOperations") {}

export const layer = Layer.effect(NavigationOperations, make())
