import { Context, Effect, Layer, Option } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { Cache, none as CacheNone } from "./Cache"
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

/** What a router reads through: a cache, and the loads in flight. */
export type Ports = Cache | Loads.Loads

const parts = new WeakMap<object, { readonly cache: CacheShape; readonly loads: Loads.Loads["Service"] }>()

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
  parts.set(store, { cache, loads })
  Memory.inspectAs(cache, store)
  return store
}

/** The store over the cache and the loads provided: how the router reads. */
export const fromPorts: Effect.Effect<StoreShape, never, Cache | Loads.Loads> =
  Effect.map(Effect.all([Cache, Loads.Loads]), ([cache, loads]) => over(cache, loads))

/** A store made with `over` (or `make`) as the cache and the loads it is made of,
 * and as itself. */
export const context = (store: StoreShape): Context.Context<Cache | Loads.Loads | Store> =>
  Option.match(Option.fromUndefinedOr(parts.get(store)), {
    onNone: () => { throw new Error("Only a store made with Store.over or Store.make has parts to provide") },
    onSome: ({ cache, loads }) => Context.make(Cache, cache).pipe(Context.add(Loads.Loads, loads), Context.add(Store, store)),
  })

/** Provides a store made with `over` (or `make`) as the cache and the loads it is
 * made of, and as itself. */
export const provide = (store: StoreShape) =>
<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Cache | Loads.Loads | Store>> =>
  Effect.provide(effect, context(store))

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. Its cache is the memory one
 * (`store/Memory`), over the `KeyValueStore` given, read through loads of its own.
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

/** The memory `Cache`, over whatever `KeyValueStore` is provided, and the loads it is
 * read through. */
export const memory: Layer.Layer<Cache | Loads.Loads, never, KeyValueStore.KeyValueStore> =
  Layer.effect(Cache, Effect.flatMap(Loads.Loads, (loads) => Memory.make(() => loads.current()))).pipe(
    // Persistence over the same KeyValueStore, which the versions use directly too.
    Layer.provide(Persistence.layerKvs),
    Layer.provideMerge(Loads.layer),
  )

/** The memory cache and its loads, and the store over them. */
export const layer: Layer.Layer<Store | Cache | Loads.Loads, never, KeyValueStore.KeyValueStore> =
  Layer.effect(Store, fromPorts).pipe(Layer.provideMerge(memory))

/** Nothing outlives the document: what a test that checks the cache asks for. */
export const layerMemory: Layer.Layer<Store | Cache | Loads.Loads> = layer.pipe(Layer.provide(KeyValueStore.layerMemory))

/** The cache that keeps nothing, and its loads: a router's default. */
export const none: Layer.Layer<Cache | Loads.Loads> = Layer.merge(CacheNone, Loads.layer)
