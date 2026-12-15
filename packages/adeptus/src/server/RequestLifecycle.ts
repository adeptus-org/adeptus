import { Boolean as Bool, Deferred, Duration, Effect, Exit, MutableRef, Scope } from "effect"

/**
 * The lifecycle of one server request: its own `Scope`, a forked `routerScope` for the
 * render's router, an idempotent `close` that drains the router and every in-flight load
 * before releasing request services, and an optional backstop timer for streamed bodies
 * that nobody ever reads or cancels.
 */
export interface RequestLifecycle {
  /** Owns the request's store, history, and `requestLayer` services. */
  readonly scope: Scope.Closeable
  /** Child scope for the render's router: closed first so nothing starts new loads while
   * request services are releasing. */
  readonly routerScope: Scope.Closeable
  /** Registers the store's `interruptLoads` effect once the request store is built. */
  readonly setEndLoads: (effect: Effect.Effect<void>) => void
  /** Stops the router and ends all in-flight loads (including any started by finalizers). */
  readonly drain: Effect.Effect<void>
  /** Closes the request once, whatever signal arrives first (body end/cancel, abort,
   * backstop, or error); any subsequent caller awaits that same close outcome. */
  readonly close: (exit: Exit.Exit<unknown, unknown>) => Effect.Effect<void>
  /** Arms a detached timer that closes the request if a streamed response outlives
   * `lifetime`. Cancelled automatically when `scope` closes normally. */
  readonly armBackstop: (lifetime: Duration.Duration) => Effect.Effect<void>
}

export const make: Effect.Effect<RequestLifecycle> = /*#__PURE__*/ Effect.gen(function* () {
  const scope = yield* Scope.make()
  const routerScope = yield* Scope.fork(scope)
  const loads = MutableRef.make<Effect.Effect<void>>(Effect.void)
  const endLoads = Effect.suspend(() => MutableRef.get(loads))
  const drain = Effect.all([Effect.exit(Scope.close(routerScope, Exit.void)), Effect.exit(endLoads)], {
    concurrency: "unbounded",
  }).pipe(Effect.flatMap(Exit.asVoidAll), Effect.ensuring(endLoads))

  // The first signal claims the close (a Deferred is completed once); every other
  // waits for how that close ended.
  const claimed = yield* Deferred.make<void>()
  const closed = yield* Deferred.make<void>()
  const close = (exit: Exit.Exit<unknown, unknown>) =>
    Effect.uninterruptible(
      Effect.flatMap(Deferred.succeed(claimed, undefined), (first) =>
        Bool.match(first, {
          onFalse: () => Deferred.await(closed),
          onTrue: () =>
            Effect.onExit(Effect.ensuring(drain, Scope.close(scope, exit)), (result) =>
              Effect.asVoid(Deferred.done(closed, result)),
            ),
        }),
      ),
    )

  const armBackstop = Effect.fnUntraced(function* (lifetime: Duration.Duration) {
    // Outside the scope it closes, so closing it never waits on itself.
    const backstop = yield* Effect.forkDetach(
      Effect.andThen(
        Effect.sleep(lifetime),
        Effect.uninterruptible(
          Effect.andThen(
            Effect.logWarning("A streamed response outlived its lifetime; its request scope is closed."),
            close(Exit.interrupt()),
          ),
        ),
      ),
      { uninterruptible: false },
    )
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => backstop.interruptUnsafe()),
    )
  })

  return {
    scope,
    routerScope,
    setEndLoads: (effect) => {
      MutableRef.set(loads, effect)
    },
    drain,
    close,
    armBackstop,
  }
})
