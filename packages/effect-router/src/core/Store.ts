import { Effect, Layer } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import type { CacheShape } from "./Cache"
import * as Loads from "./Loads"
import * as Memory from "./store/Memory"
import { reader } from "./store/Read"
import { Store } from "./store/Service"
import type { StoreShape } from "./store/Service"

export { InvalidCacheWrite, key } from "./CacheKey"
export type { CacheKey } from "./CacheKey"
export { VersionToken } from "./store/Persistence"
export { CacheRead, CacheSource, IncompatibleLoadFailure, Lifetime, ReadTiming, SnapshotStamp, spent, Store } from "./store/Service"
export type { Codec, ReadOptions, StoreShape } from "./store/Service"

/**
 * A store over a cache and the loads in flight: a read asks the cache, and what it
 * does not answer loads once for all who ask at the same time (`Loads`), its answer
 * taken by the cache. A read pins the session there is as it starts, its cache's and
 * its loads': it never writes into the session that comes after it.
 */
export const over = (cache: CacheShape, loads: Loads.Loads["Service"]): StoreShape => {
  const { current, rotate, ...port } = cache
  const store: StoreShape = {
    ...port,
    read: (name, options) => Effect.suspend(() => reader(current(), loads.current())(name, options)),
    interruptLoads: loads.interruptLoads,
    // Every load of the session it leaves ends with it: its answer, however late, is
    // never written.
    rotate: (identity) => Effect.flatMap(rotate(identity), (moved) => Effect.when(loads.rotate, Effect.succeed(moved))).pipe(Effect.asVoid),
  }
  Memory.inspectAs(cache, store)
  return store
}

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds. Its cache is the memory one
 * (`store/Memory`), over the `KeyValueStore` the Layer chooses.
 */
export const make: Effect.Effect<
  StoreShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = Effect.gen(function*() {
  const loads = yield* Loads.make
  const cache = yield* Memory.make(() => loads.current())
  return over(cache, loads)
})

/** The cache over whatever `KeyValueStore` is provided. */
export const layer: Layer.Layer<Store, never, KeyValueStore.KeyValueStore> = Layer.effect(Store, make).pipe(
  // Persistence over the same KeyValueStore, which the versions use directly too.
  Layer.provide(Persistence.layerKvs),
)

/** Nothing outlives the document: the default for tests. */
export const layerMemory: Layer.Layer<Store> = layer.pipe(Layer.provide(KeyValueStore.layerMemory))
