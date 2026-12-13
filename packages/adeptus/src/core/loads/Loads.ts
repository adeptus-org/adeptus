import { Boolean as Bool, Cause, Context, Deferred, Effect, Exit, Fiber, FiberMap, FiberSet, Iterable, Layer, MutableRef, Option, Scope } from "effect"
import type { DataKey } from "../Ids"
import type { Landed } from "../cache/CachePort"
import { IncompatibleLoadFailure } from "../cache/CacheContract"

// The loads in flight, by key: one per key, shared by every reader of it, going on
// when its readers stop waiting, and ended with the session that started it.

/** How a load is started: who its failure belongs to, and who is told of its fiber. */
export interface Starting {
  /** Its failure is typed by this reader's schema: a reader with another owner does
   * not take it as its own (`IncompatibleLoadFailure`). */
  readonly failureOwner?: object | undefined
  /** Told of the fiber the load runs in as it starts, before anything else can happen. */
  readonly onLoad?: ((fiber: Fiber.Fiber<unknown, unknown>) => void) | undefined
}

/** A refresh can only share work that began after the change it is refreshing. */
export const BeforeRefresh = Context.Reference<Option.Option<WeakSet<Fiber.Fiber<unknown, unknown>>>>(
  "adeptus/BeforeRefresh", { defaultValue: () => Option.none() },
)

/** The loads of one session. */
export interface LoadSession {
  /** The load of the key in flight, if one is. */
  readonly inFlight: (key: DataKey) => Effect.Effect<Option.Option<Fiber.Fiber<Landed, unknown>>>
  /** Whether a load of the key is in flight, as it is now. */
  readonly loading: (key: DataKey) => boolean
  /** How many loads run now, those replaced still ending included. */
  readonly size: () => number
  /** Producers already running when a refresh begins, even if another reader joins later. */
  readonly pending: () => WeakSet<Fiber.Fiber<unknown, unknown>>
  /** Starts the load of a key, in place of one in flight: `begin` runs first, in the
   * same step that makes the load the key's, and its result is the load's input. */
  readonly start: <A>(key: DataKey, begin: Effect.Effect<A>, run: (begun: A) => Effect.Effect<Landed, unknown>, starting: Starting) => Effect.Effect<Fiber.Fiber<Landed, unknown>>
  /** Waits for a key's load. One replaced by a forced read is followed to the load
   * that replaced it. */
  readonly await: (key: DataKey, fiber: Fiber.Fiber<Landed, unknown>, failureOwner: object | undefined) => Effect.Effect<Landed, unknown>
  /** Ends every load in flight, and waits for each to end, its finalizers included:
   * again, until none is left, also one a load's finalizer started as it ended. */
  readonly interruptAll: Effect.Effect<void>
}

/** The loads of one session, for as long as the scope lasts: closing it ends them. */
export const session: Effect.Effect<LoadSession, never, Scope.Scope> = Effect.gen(function*() {
  const loads = yield* FiberMap.make<DataKey, Landed, unknown>()
  const failureOwners = new WeakMap<Fiber.Fiber<Landed, unknown>, object>()
  // Every load still running, also one another load of its key replaced, which the
  // map no longer names but may still be running its finalizers. The set lets go of
  // each as it ends.
  const running = yield* FiberSet.make<Landed, unknown>()
  // While loads are being ended (`interruptAll`), one that starts then, a load's
  // finalizer reading another key, say, is ended too, at once: else the finalizer
  // that waits for it would wait for ever, and the load ending with it.
  const endingLoads = MutableRef.make(0)

  const start = Effect.fnUntraced(
    function*<A>(key: DataKey, begin: Effect.Effect<A>, run: (begun: A) => Effect.Effect<Landed, unknown>, starting: Starting) {
      const registered = yield* Deferred.make<void>()
      const begun = yield* begin
      // The loader can wake another fiber as its very first instruction. Publish
      // ownership before running user code, so that fiber can already interrupt it.
      const fiber = yield* FiberMap.run(loads, key, Effect.andThen(Deferred.await(registered), run(begun)))
      for (const owner of Option.toArray(Option.fromNullishOr(starting.failureOwner))) failureOwners.set(fiber, owner)
      FiberSet.addUnsafe(running, fiber)
      starting.onLoad?.(fiber)
      yield* Effect.when(Effect.forkDetach(Fiber.interrupt(fiber)), Effect.sync(() => MutableRef.get(endingLoads) > 0))
      yield* Deferred.succeed(registered, undefined)
      return fiber
    },
    Effect.uninterruptible,
  )

  const awaitLoad = (key: DataKey, fiber: Fiber.Fiber<Landed, unknown>, failureOwner: object | undefined): Effect.Effect<Landed, unknown> =>
    Effect.flatMap(Fiber.await(fiber), (exit) =>
      Bool.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
        onFalse: () =>
          Bool.match(failureOwner !== undefined && failureOwners.get(fiber) !== failureOwner, {
            onTrue: () => Effect.catch(exit, () => Effect.die(new IncompatibleLoadFailure({ key }))),
            onFalse: () => exit,
          }),
        onTrue: () =>
          Effect.flatMap(FiberMap.get(loads, key), (next) =>
            Option.match(Option.filter(next, (other) => other !== fiber), {
              onNone: () => exit,
              onSome: (other) => awaitLoad(key, other, failureOwner),
            })),
      }))

  const endAll: Effect.Effect<void> = Effect.suspend(() =>
    Bool.match(Iterable.isEmpty(running), {
      onTrue: () => Effect.void,
      onFalse: () => Effect.andThen(FiberSet.clear(running), endAll),
    }))

  return {
    inFlight: (key) => FiberMap.get(loads, key),
    loading: (key) => FiberMap.hasUnsafe(loads, key),
    size: () => Iterable.size(running),
    pending: () => new WeakSet(running),
    start,
    await: awaitLoad,
    interruptAll: Effect.acquireUseRelease(
      Effect.sync(() => MutableRef.update(endingLoads, (n) => n + 1)),
      () => endAll,
      () => Effect.sync(() => MutableRef.update(endingLoads, (n) => n - 1)),
    ),
  } satisfies LoadSession
})

/**
 * The loads in flight, as a service: those of the session there is now. Moving to
 * another session (`rotate`) ends every load of the one before, whose answer, however
 * late, is never anybody's.
 */
export class Loads extends Context.Service<Loads, {
  readonly current: () => LoadSession
  readonly rotate: Effect.Effect<void>
  readonly interruptLoads: Effect.Effect<void>
}>()("adeptus/Loads") {}

export const make: Effect.Effect<Loads["Service"], never, Scope.Scope> = Effect.gen(function*() {
  const scope = yield* Scope.Scope
  const open = Effect.gen(function*() {
    const child = yield* Scope.fork(scope)
    const loads = yield* session.pipe(Effect.provideService(Scope.Scope, child))
    return { child, loads }
  })
  const current = MutableRef.make(yield* open)
  return {
    current: () => MutableRef.get(current).loads,
    rotate: Effect.uninterruptible(Effect.gen(function*() {
      const next = yield* open
      const old = MutableRef.getAndSet(current, next)
      yield* Scope.close(old.child, Exit.void)
    })),
    interruptLoads: Effect.suspend(() => MutableRef.get(current).loads.interruptAll),
  }
})

export const layer: Layer.Layer<Loads> = Layer.effect(Loads, make)
