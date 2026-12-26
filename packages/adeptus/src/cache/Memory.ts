import { Clock, Effect, Exit, MutableRef, Option, PubSub, Random, Scope, Semaphore } from "effect"
import type { CacheShape } from "../core/cache/CachePort"
import { CacheStorage } from "../core/cache/CacheStorage"
import type { LoadSession } from "../core/loads/Loads"
import * as Generation from "./session/Generation"
import type { Retention } from "./session/Inputs"
import type { ExpiryBatch } from "../core/cache/CacheContract"

/** What a test may inspect of a memory cache, beside its port: what a key's value was
 * built from, as its last load said. */
export interface MemoryInspection {
  readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
}

const inspections = new WeakMap<object, MemoryInspection>()

/** The inspection of a memory cache: None for any other. */
export const inspection = (cache: object): Option.Option<MemoryInspection> =>
  Option.fromUndefinedOr(inspections.get(cache))

/**
 * The framework's `Cache`: what it holds in memory, and behind memory in the
 * `CacheStorage` the Layer chooses (memory, a storage of the platform, or the app's
 * own), with the times each response allowed. Versions, locks, contracts and expiry
 * are its own, over that port.
 *
 * - What is held lives in one `Ref`, changed atomically. Every write, expiry and
 *   invalidation moves its clock; a load's answer is written only if neither its key
 *   nor a tag of its data moved since the load began, so a late answer never
 *   overwrites a later one.
 * - Each key has a version: a token written with every value, in this tab or another.
 * - A `PubSub` tells of every key whose value changed.
 * - One session at a time: moving to another drops what memory held, and its storage
 *   and versions become the session's own.
 *
 * `loads` tells which keys load now, which memory keeps while they do. `retention`
 * says how long an entry nothing uses stays, and whether it then leaves the storage
 * too (a storage that is only memory).
 */
const assemble = /*#__PURE__*/ Effect.fnUntraced(function* (
  loads: () => Pick<LoadSession, "loading" | "inFlight" | "pending" | "size">,
  retention: Retention,
  storage: Generation.OpenStorage,
): Effect.fn.Return<CacheShape, never, Scope.Scope> {
  const clock = yield* Clock.Clock
  const scope = yield* Scope.Scope
  const consumers = new Set<(key: string) => boolean>()
  const changed = yield* PubSub.unbounded<string>()
  const batches = yield* PubSub.unbounded<ExpiryBatch>()
  const shared = { clock, storage, consumers, changed, batches, loads, retention }
  const acquire = Effect.fnUntraced(function* (id: string) {
    const child = yield* Scope.fork(scope)
    const service = yield* Generation.open(id, shared).pipe(
      Effect.provideService(Scope.Scope, child),
      Effect.onError((cause) => Scope.close(child, Exit.failCause(cause))),
    )
    return { identity: id, service, child }
  })
  const rotations = yield* Semaphore.make(1)
  const current = MutableRef.make(yield* acquire(""))
  const service = () => MutableRef.get(current).service
  // Delegate when an Effect runs, so one prepared before a rotation still reads the
  // current session. An operation already in progress retains its original one.
  const mutations: CacheShape["mutations"] = {
    set: (key, data) => Effect.suspend(() => service().mutations.set(key, data)),
    update: (key, change) => Effect.suspend(() => service().mutations.update(key, change)),
    expire: (keys) => Effect.suspend(() => service().mutations.expire(keys)),
  }
  const cache: CacheShape = {
    mutations,
    current: service,
    claim: (...args) => Effect.suspend(() => service().claim(...args)),
    peek: (name) => service().peek(name),
    knows: (key) => service().knows(key),
    holds: (...args) => Effect.suspend(() => service().holds(...args)),
    snapshot: (...args) => service().snapshot(...args),
    adopt: (...args) => Effect.suspend(() => service().adopt(...args)),
    reserve: (...args) => Effect.suspend(() => service().reserve(...args)),
    set: (key, data) => Effect.ignore(mutations.set(key, data)),
    update: (key, change) => Effect.ignore(mutations.update(key, change)),
    invalidate: (key) => Effect.suspend(() => service().invalidate(key)),
    version: (key) => Effect.suspend(() => service().version(key)),
    expire: (keys) =>
      mutations.expire(keys).pipe(Effect.orElseSucceed(Option.none), Effect.map(Option.getOrElse(() => []))),
    inspect: Effect.suspend(() => service().inspect ?? Effect.succeed([])),
    dependentsOf: (names) => Effect.suspend(() => service().dependentsOf?.(names) ?? Effect.succeed([...names])),
    // Moved only to another session: two routers over one cache that follow one
    // session both hear its change, and the second finds it already the session's,
    // with what the first loaded for it.
    rotate: (identity) =>
      rotations
        .withPermits(1)(
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              if (MutableRef.get(current).identity === identity) return false
              const next = yield* restore(acquire(identity))
              const old = MutableRef.getAndSet(current, next)
              yield* Scope.close(old.child, Exit.void)
              return true
            }),
          ),
        )
        .pipe(Effect.withSpan("Store.rotate")),
    retainWhile: (holds) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() => {
            consumers.add(holds)
          }),
          () =>
            Effect.sync(() => {
              consumers.delete(holds)
            }),
        ),
      ),
    changes: PubSub.subscribe(changed),
    expirations: PubSub.subscribe(batches),
  }
  inspections.set(cache, { dependencies: (key) => Effect.suspend(() => service().dependencies(key)) })
  return cache
})

type Loading = () => Pick<LoadSession, "loading" | "inFlight" | "pending" | "size">

/** Private memory has no text adapter or external storage requirements. */
export const local = (loads: Loading, idleMillis: number) =>
  assemble(loads, { idleMillis, forgetsStored: true }, Generation.local)

/** Bind the persistent adapter only when a shared cache was selected. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (loads: Loading, idleMillis: number) {
  const storage = yield* CacheStorage
  const random = yield* Random.Random
  const clock = yield* Clock.Clock
  return yield* assemble(loads, { idleMillis, forgetsStored: false }, Generation.persistent(storage, clock, random))
})
