import { Clock, Effect, Exit, Layer, MutableRef, PubSub, Random, Scope, Semaphore } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { bindCacheKey } from "./CacheKey"
import * as Generation from "./store/Generation"
import { expiryBatches, Store } from "./store/Service"
import type { ExpiryBatch, PatchRequest, StoreShape } from "./store/Service"

export { InvalidCacheWrite, key } from "./CacheKey"
export type { CacheKey } from "./CacheKey"
export { VersionToken } from "./store/Persistence"
export { PatchId } from "./store/State"
export { CacheRead, CacheSource, IncompatibleLoadFailure, inspect, Lifetime, ReadTiming, SnapshotStamp, Store } from "./store/Service"
export type { Codec, InspectedEntry, ReadOptions, StoreShape } from "./store/Service"

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds.
 *
 * - Loads run in a `FiberMap`, one per key: shared by every reader, and going on
 *   when its readers stop waiting. A forced read joins a load that started after the
 *   key was last written, and replaces it otherwise.
 * - What is held lives in one `Ref`, changed atomically. Every write,
 *   expiry and invalidation moves its clock; a load writes only if neither its key
 *   nor a tag of its data moved since it started, so a late answer never overwrites
 *   a later one.
 * - Behind memory, `Persistence` over the `KeyValueStore` the Layer chooses (memory
 *   here; a storage of the platform, as `web/WebStore` gives) keeps what a read names a schema for, with the
 *   times its response allowed. Each key also has a version there: a token written
 *   with every value, which tells a snapshot in a history entry from whatever was
 *   written after it, in this tab or another.
 * - A `PubSub` tells of every key whose value changed.
 */
export const make: Effect.Effect<
  StoreShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = Effect.gen(function*() {
  const clock = yield* Clock.Clock
  const scope = yield* Scope.Scope
  const kvs = yield* KeyValueStore.KeyValueStore
  const persistence = yield* Persistence.Persistence
  const random = yield* Random.Random
  const consumers = new Set<(key: string) => boolean>()
  const changed = yield* PubSub.unbounded<string>()
  const expired = yield* PubSub.unbounded<string>()
  const batches = yield* PubSub.unbounded<ExpiryBatch>()
  // The optimistic changes made over this store, numbered as they are made: for the
  // life of the store its users hold, through every session it moves to, so an id
  // told before a move never names a change made after it.
  const patches = MutableRef.make(0)
  const shared = { clock, kvs, persistence, random, consumers, changed, expired, batches, patches }
  const acquire = Effect.fnUntraced(function*(id: string) {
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
  // current namespace. An operation already in progress retains its original store.
  return {
    [bindCacheKey]: (...args) => Effect.suspend(() => service()[bindCacheKey](...args)),
    read: (...args) => Effect.suspend(() => service().read(...args)),
    interruptLoads: Effect.suspend(() => service().interruptLoads),
    peek: (name) => service().peek(name),
    knows: (key) => service().knows(key),
    inspect: (key) => service().inspect(key),
    holds: (...args) => Effect.suspend(() => service().holds(...args)),
    snapshot: (...args) => service().snapshot(...args),
    seed: (...args) => Effect.suspend(() => service().seed(...args)),
    adopt: (...args) => Effect.suspend(() => service().adopt(...args)),
    revoke: (...args) => Effect.suspend(() => service().revoke(...args)),
    lifetime: (key) => Effect.suspend(() => service().lifetime(key)),
    isCurrent: (...args) => Effect.suspend(() => service().isCurrent(...args)),
    set: (key, data) => Effect.suspend(() => service().set(key, data)),
    update: (key, change) => Effect.suspend(() => service().update(key, change)),
    invalidate: (key) => Effect.suspend(() => service().invalidate(key)),
    version: (key) => Effect.suspend(() => service().version(key)),
    patch: <A>(...request: PatchRequest<A>) => Effect.suspend(() => service().patch(...request)),
    keep: (...args) => Effect.suspend(() => service().keep(...args)),
    unpatch: (...args) => Effect.suspend(() => service().unpatch(...args)),
    expire: (keys) => Effect.suspend(() => service().expire(keys)),
    touch: (keys) => Effect.suspend(() => service().touch(keys)),
    dependOn: (key, reads) => Effect.suspend(() => service().dependOn(key, reads)),
    dependencies: (key) => Effect.suspend(() => service().dependencies(key)),
    // Moved only to another session: two routers over one store that follow one
    // session both hear its change, and the second finds the store already the
    // session's, with what the first loaded for it.
    rotate: (identity) => rotations.withPermits(1)(Effect.uninterruptibleMask((restore) => Effect.when(
      Effect.gen(function*() {
        const next = yield* restore(acquire(identity))
        const old = MutableRef.getAndSet(current, next)
        yield* Scope.close(old.child, Exit.void)
      }),
      Effect.sync(() => MutableRef.get(current).identity !== identity),
    ))).pipe(Effect.asVoid, Effect.withSpan("Store.rotate")),
    retainWhile: (holds) => Effect.asVoid(Effect.acquireRelease(
      Effect.sync(() => { consumers.add(holds) }),
      () => Effect.sync(() => { consumers.delete(holds) }),
    )),
    changes: PubSub.subscribe(changed),
    expirations: PubSub.subscribe(expired),
    [expiryBatches]: PubSub.subscribe(batches),
  } satisfies StoreShape
})

/** The cache over whatever `KeyValueStore` is provided. */
export const layer: Layer.Layer<Store, never, KeyValueStore.KeyValueStore> = Layer.effect(Store, make).pipe(
  // Persistence over the same KeyValueStore, which the versions use directly too.
  Layer.provide(Persistence.layerKvs),
)

/** Nothing outlives the document: the default for tests. */
export const layerMemory: Layer.Layer<Store> = layer.pipe(Layer.provide(KeyValueStore.layerMemory))
