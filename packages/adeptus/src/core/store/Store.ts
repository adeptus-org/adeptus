import { Context, Effect, Layer } from "effect"
import { Cache, none as CacheNone } from "../cache/Cache"
import type { CacheShape } from "../cache/CachePort"
import * as Loads from "../loads/Loads"
import { reader } from "./Read"
import { Store } from "./Service"
import type { StoreShape } from "./Service"

export { DataKey } from "../Ids"
export { InvalidCacheWrite, key } from "../cache/CacheKey"
export type { CacheKey } from "../cache/CacheKey"
export { CacheRead, CacheSource, IncompatibleLoadFailure, Lifetime, ReadTiming, remainingAt, SnapshotStamp, spent, VersionToken } from "../cache/CacheContract"
export type { Codec, ReadOptions } from "../cache/CacheContract"
export { Store } from "./Service"
export type { StoreShape } from "./Service"

/** What a router reads through: a cache, and the loads in flight. */
export type Ports = Cache | Loads.Loads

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
    ports: { cache, loads },
  }
  return store
}

/** The store over the cache and the loads provided: how the router reads. */
export const fromPorts: Effect.Effect<StoreShape, never, Cache | Loads.Loads> =
  /*#__PURE__*/ Effect.map(/*#__PURE__*/ Effect.all([Cache, Loads.Loads]), ([cache, loads]) => over(cache, loads))

/** A store as the cache and the loads it is made of, and as itself. */
export const context = (store: StoreShape): Context.Context<Cache | Loads.Loads | Store> =>
  Context.make(Cache, store.ports.cache).pipe(Context.add(Loads.Loads, store.ports.loads), Context.add(Store, store))

/** Provides a store as the cache and the loads it is made of, and as itself. */
export const provide = (store: StoreShape) =>
<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Cache | Loads.Loads | Store>> =>
  Effect.provide(effect, context(store))

/** The store over the cache and the loads provided, as a Layer. */
export const layer: Layer.Layer<Store, never, Ports> = /*#__PURE__*/ Layer.effect(Store, fromPorts)

/** The ports a router reads through: the cache given, and the loads in flight the
 * framework adds under it (a cache that coordinates with them, `@adeptus/core/cache`'s,
 * needs them). What the cache fails with is theirs; what else it needs, theirs too. */
export const ports = <E, R>(cache: Layer.Layer<Cache, E, R>): Layer.Layer<Ports, E, Exclude<R, Loads.Loads>> =>
  cache.pipe(Layer.provideMerge(Loads.layer))

/** The cache that keeps nothing, and its loads. */
export const none: Layer.Layer<Ports> = /* @__PURE__ */ ports(CacheNone)
