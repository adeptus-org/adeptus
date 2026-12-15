import { Cause, Context, Deferred, Effect, Exit, FiberSet, MutableHashMap, MutableRef, Option, Result } from "effect"
import type { Fiber, Scope } from "effect"
import { detached } from "../../effect/services"
import { NavigationAborted } from "../../errors"
import type { RouterInfo } from "../../Navigation"
import type { Committed, DocumentLoad, FailedNavigationState } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

/** What `router.navigate` waits for, by the token it sends with its navigation. */
export interface Operation {
  readonly token: string
  readonly deferred: Deferred.Deferred<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>
  /** Where it leads now, and by how many redirects: a guard's redirect moves both. */
  readonly href: string
  readonly attempt: number
  /** Done once whoever waits stops waiting (interrupted): its navigation is given up
   * while it is still being decided. */
  readonly abandoned: Deferred.Deferred<void>
}

type Outcome = Result.Result<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>

/** The navigations someone waits for, by the token each carries in its `RouterInfo`. */
export interface Operations {
  /** Work started from the history's or a renderer's callbacks, ended with the router. */
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
  /** Starts a navigation by the token it is given, and waits for how it ends. */
  readonly awaitOperation: (
    href: string,
    start: (token: string) => Effect.Effect<void>,
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>
  /** Done once whoever waits for this navigation has given it up. */
  readonly abandonedBy: (info: RouterInfo) => Effect.Effect<void>
  /** A guard of this attempt led to `href`: the next attempt speaks for it. */
  readonly redirect: (info: RouterInfo, href: string, attempt: number) => Effect.Effect<void>
  /** Tells whoever waits how its navigation ended. */
  readonly settle: (info: RouterInfo, outcome: Outcome) => Effect.Effect<void>
  /** Tells whoever waits that the router itself broke on its navigation. */
  readonly breakOperation: (info: RouterInfo, cause: Cause.Cause<never>) => Effect.Effect<void>
  /** Tells whoever waits that its navigation was aborted. */
  readonly abortAttempt: (info: RouterInfo, href: string) => Effect.Effect<void>
}

/** The navigations someone waits for (`router.navigate`), told how each ended: the
 * whole protocol of one, from its start to its answer, through its redirects. Those
 * still waiting when the router stops are told they were aborted. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (): Effect.fn.Return<Operations, never, Scope.Scope> {
  const tokens = MutableHashMap.empty<string, Operation>()
  /** Work started from history/renderer callbacks, detached from the caller's span and ended with the router. */
  const fork = yield* detached(FiberSet.makeRuntime<never>())
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      MutableHashMap.values(tokens),
      (operation) => Deferred.fail(operation.deferred, new NavigationAborted({ href: operation.href })),
      { discard: true },
    ),
  )
  const tokenCount = MutableRef.make(0)
  /** The navigation `router.navigate` waits for, if this is still its attempt: one
   * a redirect has since replaced speaks for it no more. */
  const operationOf = (info: RouterInfo): Option.Option<Operation> =>
    Option.filter(
      Option.flatMap(info.token, (token) => MutableHashMap.get(tokens, token)),
      (operation) => operation.attempt === info.redirects,
    )
  const forget = (operation: Operation) => Effect.sync(() => MutableHashMap.remove(tokens, operation.token))
  /** Starts a navigation by the token it is given, and waits for how it ends. It is
   * forgotten once it is told how it ended, or once the waiting ends otherwise. A
   * waiting that is interrupted gives its navigation up (`abandonedBy`): kept until its
   * decision is told it ended, which is then when it is forgotten. */
  const awaitOperation = (href: string, start: (token: string) => Effect.Effect<void>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const token = yield* Effect.sync(() => `navigation:${MutableRef.incrementAndGet(tokenCount)}`)
        const deferred = yield* Deferred.make<Committed | DocumentLoad, NavigationAborted | FailedNavigationState>()
        const operation: Operation = { token, deferred, href, attempt: 0, abandoned: yield* Deferred.make<void>() }
        MutableHashMap.set(tokens, token, operation)
        yield* start(token)
        return yield* restore(Deferred.await(deferred)).pipe(
          Effect.onExit((exit) =>
            Exit.hasInterrupts(exit) ? Deferred.succeed(operation.abandoned, undefined) : forget(operation),
          ),
        )
      }),
    )
  /** Done once whoever waits for this navigation has given it up; never when nobody
   * waits for it. */
  const abandonedBy = (info: RouterInfo): Effect.Effect<void> =>
    Option.match(operationOf(info), {
      onNone: () => Effect.never,
      onSome: (operation) => Deferred.await(operation.abandoned),
    })
  /** A guard of this attempt led elsewhere: the one waiting is told by the next attempt,
   * to `href`, and this one speaks for it no more. */
  const redirect = (info: RouterInfo, href: string, attempt: number) =>
    Effect.sync(() => {
      const operation = operationOf(info)
      if (Option.isSome(operation)) {
        MutableHashMap.set(tokens, operation.value.token, { ...operation.value, attempt, href })
      }
    })
  const settle = Effect.fn("Router.settle", { captureStackTrace: false })(function* (
    info: RouterInfo,
    outcome: Outcome,
  ) {
    yield* Option.match(operationOf(info), {
      onNone: () => Effect.void,
      onSome: (operation) =>
        Effect.andThen(
          Result.match(outcome, {
            onSuccess: (told) => Deferred.succeed(operation.deferred, told),
            onFailure: (error) => Deferred.fail(operation.deferred, error),
          }),
          forget(operation),
        ),
    })
  })
  /** Tells whoever waits for a navigation that the router itself broke on it. */
  const breakOperation = (info: RouterInfo, cause: Cause.Cause<never>) =>
    Option.match(operationOf(info), {
      onNone: () => Effect.void,
      onSome: (operation) => Effect.andThen(Deferred.failCause(operation.deferred, cause), forget(operation)),
    })
  const abortAttempt = (info: RouterInfo, href: string) =>
    // The failure is made only for someone waiting: most attempts nobody waits for, and
    // a commit holds this effect whether or not it runs.
    Effect.suspend(() =>
      Option.match(operationOf(info), {
        onNone: () => Effect.void,
        onSome: () => settle(info, Result.fail(new NavigationAborted({ href }))),
      }),
    )
  return { fork: (effect) => fork(effect), awaitOperation, abandonedBy, redirect, settle, breakOperation, abortAttempt }
})

/** The operations that wait for a navigation's outcome: whoever asked is told how it ended. */
export class NavigationOperations
  extends /*#__PURE__*/ Context.Service<NavigationOperations, Operations>()("adeptus/router/NavigationOperations") {}

export const piece = /*#__PURE__*/ Wiring.piece(NavigationOperations, make())
