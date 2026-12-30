/**
 * The loads in flight, by key: one per key, shared by every reader of it, and ended
 * with the session that started it. What a cache is read through.
 *
 * @since 0.1.0
 * @category Cache
 */

import {
  Boolean as Bool,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  FiberSet,
  Iterable,
  Latch,
  Layer,
  MutableRef,
  Option,
  Scope,
} from "effect"
import type { DataKey } from "../Ids"
import type { Landed } from "../cache/CachePort"
import type { LentLoad } from "../cache/CacheContract"
import { CurrentRevalidation, covers, policyFor, replacement, type Intent } from "./Revalidation"
import { Enclosing, Producing } from "./Execution"
import * as Hints from "./Hints"
import * as Producers from "./Producers"

// The loads in flight, by key: one per key, shared by every reader of it, going on
// for a while when its readers stop waiting (`ABANDONED_LOAD_GRACE`), and ended with
// the session that started it.

/** How long a load nobody waits for any more goes on before it is ended.
 *
 * @since 0.2.0
 * @category Cache
 */
export const ABANDONED_LOAD_GRACE: Duration.Input = "5 seconds"

/** How a load is started: who its failure belongs to, and who is told of its fiber.
 *
 * @since 0.1.0
 * @category Cache
 */
export interface Starting {
  /** Its failure is typed by this reader's schema: a reader with another owner does
   * not take it as its own (`IncompatibleLoadFailure`). */
  readonly failureOwner: Option.Option<object>
  /** Told of the load as it starts, before anything else can happen. */
  readonly onLoad: Option.Option<(load: LentLoad) => void>
  /** Runs for a reader joining compatible work, before it waits for the result.
   * @since 0.3.0
   */
  readonly onJoin?: ((load: LentLoad) => Effect.Effect<void>) | undefined
}

/** The loads of one session.
 *
 * @since 0.1.0
 * @category Cache
 */
export interface LoadSession {
  /** The load of the key in flight, if one is. */
  readonly inFlight: (key: DataKey) => Effect.Effect<Option.Option<Producers.Producer>>
  /** Whether a load of the key is in flight, as it is now. */
  readonly loading: (key: DataKey) => boolean
  /** How many loads run now, those replaced still ending included. */
  readonly size: () => number
  /** Producers already running when a refresh begins, even if another reader joins later. */
  readonly pending: () => WeakSet<Fiber.Fiber<unknown, unknown>>
  /** Starts the load of a key, in place of one in flight: the producer
   * runs `begin` after registration and passes its result to the load. */
  readonly start: <A>(
    key: DataKey,
    begin: Effect.Effect<A>,
    run: (begun: A) => Effect.Effect<Landed, unknown>,
    starting: Starting,
  ) => Effect.Effect<Producers.Producer>
  /** Join compatible work or register a new producer before calling `begin`.
   * `run` receives the effective revalidation requirement after replacement.
   * @since 0.3.0
   */
  readonly acquire: <A>(
    key: DataKey,
    begin: Effect.Effect<A>,
    run: (begun: A, force: boolean) => Effect.Effect<Landed, unknown>,
    starting: Starting & {
      readonly force: boolean
      /** Whether an answer that already landed is still the key's, for a reader the load
       * answers after the fact. Without it, only one the cache kept is.
       * @since 0.8.8
       */
      readonly isCurrent?: ((landed: Landed) => boolean) | undefined
    },
    current: () => boolean,
  ) => Effect.Effect<Producers.Producer>
  /** What a live feed asked to read again, and the work it waits for.
   * @since 0.8.0
   */
  readonly hints: Hints.Hints
  /** Ends every load in flight, and waits for each to end, its finalizers included:
   * again, until none is left, also one a load's finalizer started as it ended. */
  readonly interruptAll: Effect.Effect<void>
}

/** Whether a load still answers its readers: running, or ended with an answer that is still its key's. */
const answers = (load: Producers.Producer, isCurrent: (landed: Landed) => boolean = ({ keep }) => keep) =>
  Option.match(Option.fromUndefinedOr(load.fiber.pollUnsafe()), {
    onNone: () => true,
    onSome: (exit) => Exit.isSuccess(exit) && isCurrent(exit.value),
  })

/** The loads of one session, for as long as the scope lasts: closing it ends them.
 *
 * @since 0.1.0
 * @category Cache
 */
export const session: Effect.Effect<LoadSession, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  const scope = yield* Scope.Scope
  // Every load still running, also one another load of its key replaced, which the
  // map no longer names but may still be running its finalizers. The set lets go of
  // each as it ends.
  const running = yield* FiberSet.make<Landed, unknown>()
  // While loads are being ended (`interruptAll`), one that starts then, a load's
  // finalizer reading another key, say, is ended too, at once: else the finalizer
  // that waits for it would wait for ever, and the load ending with it.
  const endingLoads = MutableRef.make(0)
  const accepting = () => scope.state._tag !== "Closed" && MutableRef.get(endingLoads) === 0
  const live = () => Bool.match(scope.state._tag === "Closed", { onTrue: () => [], onFalse: () => running })
  /** A load every reader stopped waiting for (a navigation superseded, a screen left)
   * goes on for a while, which a reader coming back (Back, a retry, the link pressed
   * after its prefetch) joins; with still none then, it is ended, its signal aborted. */
  // A new departure replaces this producer's deadline. A successor has its own fiber.
  const deadlines = yield* FiberMap.make<number, void, never>()
  const abandon: Producers.Abandon = (id, end) =>
    Effect.asVoid(FiberMap.run(deadlines, id, Effect.andThen(Effect.sleep(ABANDONED_LOAD_GRACE), end)))
  const ended = yield* Latch.make()
  const producers = Producers.make(accepting, abandon, () => {
    ended.openUnsafe()
  })
  const hints = yield* Hints.make(producers.keys, ended)

  const start = Effect.fnUntraced(function* <A>(
    key: DataKey,
    begin: Effect.Effect<A>,
    run: (begun: A) => Effect.Effect<Landed, unknown>,
    starting: Starting,
    intent: Intent = { force: false },
  ) {
    const registered = yield* Deferred.make<symbol>()
    const at = yield* Clock.currentTimeMillis
    // The loader can wake another fiber as its very first instruction. Publish
    // ownership before running user code, so that fiber can already interrupt it.
    const fiber = yield* FiberSet.run(
      running,
      Effect.flatMap(Deferred.await(registered), (execution) =>
        Effect.flatMap(Effect.fiber, (self) =>
          Effect.flatMap(begin, run).pipe(
            Effect.provideService(Producing, execution),
            Effect.provideService(Enclosing, self),
          ),
        ),
      ),
    )
    // The load its starter reads for, if any, counts as waiting for it from the start.
    const producer = producers.install(key, fiber, starting.failureOwner, intent, at, yield* Enclosing)
    // A failed registration must leave neither a running loader nor a key
    // waiting forever for a gate its caller will never open.
    yield* Option.match(starting.onLoad, {
      onNone: () => Effect.void,
      onSome: (register) => Effect.sync(() => register(producer)).pipe(Effect.onError(() => Fiber.interrupt(fiber))),
    })
    // A cleanup can start its own load. Let it enter with the borrowed
    // services still alive, then interrupt it so the cleanup can finish.
    yield* Effect.when(
      Effect.forkIn(Fiber.interrupt(fiber), scope),
      Effect.sync(() => !accepting()),
    )
    yield* Deferred.succeed(registered, producer.execution)
    return producer
  }, Effect.uninterruptible)

  // Registration precedes even a suspending durable begin. Other keys and
  // readers never wait for storage to discover who owns this execution.
  const acquire: LoadSession["acquire"] = (key, begin, run, starting, current) =>
    Effect.gen(function* () {
      const policy = yield* policyFor(key)
      const intent = { force: starting.force, policy }
      // The load that was waiting for the very answer that made the key old: joined,
      // running or landed, unless it ended with an answer that is not its key's (one still
      // older than a change after its reloads, or a no-store one something replaced
      // since). An explicit expiry forces the read, and always loads again.
      const answering = intent.force ? undefined : policy?.answering?.(key)
      if (answering && answers(answering, starting.isCurrent)) {
        if (starting.onJoin) yield* starting.onJoin(answering)
        return answering
      }
      const active = producers.get(key)
      const visit = yield* Producers.Visit
      const retried = Option.exists(active, (load) => load.yieldsTo(visit))
      if (
        Option.isSome(active) &&
        !retried &&
        (!intent.force || current()) &&
        (policy?.renewed?.(key, active.value.fiber) ||
          (!policy?.before.has(active.value.fiber) && covers(active.value.intent, intent)))
      ) {
        if (starting.onJoin) yield* starting.onJoin(active.value)
        return active.value
      }
      const previous = Option.getOrUndefined(active)?.intent
      const next = previous ? replacement(policy, previous) : policy
      const force = intent.force || previous?.force === true
      // What it waited for can hang too: whatever its age, it is loaded again with it.
      const visiting = retried ? { replaces: yield* Clock.currentTimeMillis } : visit
      return yield* start(
        key,
        begin,
        (from) =>
          run(from, force).pipe(
            Effect.provideService(CurrentRevalidation, next),
            Effect.provideService(Producers.Visit, visiting),
          ),
        starting,
        { force, policy: next },
      )
    })

  const endAll: Effect.Effect<void> = Effect.suspend(() =>
    Bool.match(Iterable.isEmpty(live()), {
      onTrue: () => Effect.void,
      onFalse: () => Effect.andThen(FiberSet.clear(running), endAll),
    }),
  )

  return {
    inFlight: (key) => Effect.sync(() => producers.get(key)),
    loading: producers.has,
    size: () => Iterable.size(live()),
    pending: () => new WeakSet(live()),
    start,
    acquire,
    hints,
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
 *
 * @since 0.1.0
 * @category Cache
 */
export class Loads
  extends /*#__PURE__*/ Context.Service<
    Loads,
    {
      readonly current: () => LoadSession
      readonly rotate: Effect.Effect<void>
      readonly interruptLoads: Effect.Effect<void>
    }
  >()("adeptus/Loads") {}

/** The loads in flight, for as long as the scope lasts: a session of loads at a time,
 * the next opened by `rotate`, and every one ended when the scope closes.
 *
 * @since 0.1.0
 * @category Cache
 */
export const make: Effect.Effect<Loads["Service"], never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  const scope = yield* Scope.Scope
  const open = Effect.gen(function* () {
    const child = yield* Scope.fork(scope)
    const loads = yield* session.pipe(Effect.provideService(Scope.Scope, child))
    return { child, loads }
  })
  const current = MutableRef.make(yield* open)
  return {
    current: () => MutableRef.get(current).loads,
    rotate: Effect.uninterruptible(
      Effect.gen(function* () {
        const next = yield* open
        const old = MutableRef.getAndSet(current, next)
        yield* Scope.close(old.child, Exit.void)
      }),
    ),
    interruptLoads: Effect.suspend(() => MutableRef.get(current).loads.interruptAll),
  }
})

/** The loads in flight, as a Layer: `make`, closed with the Layer's scope.
 *
 * @since 0.1.0
 * @category Cache
 */
export const layer: Layer.Layer<Loads> = /*#__PURE__*/ Layer.effect(Loads, make)
