/**
 * The router's data store: a `Cache` read through the loads in flight (`Loads`), its
 * keys, and the Layers that build it over its ports.
 *
 * @since 0.1.0
 * @category Cache
 */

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
export {
  CacheRead,
  CacheSource,
  IncompatibleLoadFailure,
  Lifetime,
  ReadTiming,
  remainingAt,
  SnapshotStamp,
  spent,
  VersionToken,
} from "../cache/CacheContract"
export type { Codec, ReadOptions } from "../cache/CacheContract"
export { Store } from "./Service"
export type { StoreShape } from "./Service"

/** What a router reads through: a cache, and the loads in flight.
 *
 * @since 0.1.0
 * @category Cache
 */
export type Ports = Cache | Loads.Loads

/**
 * A store over a cache and the loads in flight: a read asks the cache, and what it
 * does not answer loads once for all who ask at the same time (`Loads`), its answer
 * taken by the cache. A read pins the session there is as it starts, its cache's and
 * its loads': it never writes into the session that comes after it.
 *
 * @since 0.1.0
 * @category Cache
 */
export const over = (cache: CacheShape, loads: Loads.Loads["Service"]): StoreShape => {
  const { current, rotate, ...port } = cache
  // A write answers the hints that came before it: its own reads start after them.
  const covering = <A, E>(names: ReadonlyArray<string>, write: Effect.Effect<A, E>) =>
    Effect.suspend(() => {
      loads.current().hints.cover(names)
      return write
    })
  const store: StoreShape = {
    ...port,
    expire: (names) => covering(names, port.expire(names)),
    invalidate: (key) => covering([key], port.invalidate(key)),
    mutations: { ...port.mutations, expire: (names) => covering(names, port.mutations.expire(names)) },
    read: (name, options) => Effect.suspend(() => reader(current(), loads.current(), port.knows)(name, options)),
    interruptLoads: loads.interruptLoads,
    // Every load of the session it leaves ends with it: its answer, however late, is
    // never written.
    rotate: (identity) =>
      Effect.flatMap(rotate(identity), (moved) => Effect.when(loads.rotate, Effect.succeed(moved))).pipe(Effect.asVoid),
    ports: { cache, loads },
  }
  return store
}

/** The store over the cache and the loads provided: how the router reads.
 *
 * @since 0.1.0
 * @category Cache
 */
export const fromPorts: Effect.Effect<StoreShape, never, Cache | Loads.Loads> = /*#__PURE__*/ Effect.map(
  /*#__PURE__*/ Effect.all([Cache, Loads.Loads]),
  ([cache, loads]) => over(cache, loads),
)

/** A store as the cache and the loads it is made of, and as itself.
 *
 * @since 0.1.0
 * @category Cache
 */
export const context = (store: StoreShape): Context.Context<Cache | Loads.Loads | Store> =>
  Context.make(Cache, store.ports.cache).pipe(Context.add(Loads.Loads, store.ports.loads), Context.add(Store, store))

/** Provides a store as the cache and the loads it is made of, and as itself.
 *
 * @since 0.1.0
 * @category Cache
 */
export const provide =
  (store: StoreShape) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, Cache | Loads.Loads | Store>> =>
    Effect.provide(effect, context(store))

/** The store over the cache and the loads provided, as a Layer.
 *
 * @since 0.1.0
 * @category Cache
 */
export const layer: Layer.Layer<Store, never, Ports> = /*#__PURE__*/ Layer.effect(Store, fromPorts)

/** The ports a router reads through: the cache given, and the loads in flight the
 * framework adds under it (a cache that coordinates with them, `@adeptus/core/cache`'s,
 * needs them). What the cache fails with is theirs; what else it needs, theirs too.
 *
 * @since 0.1.0
 * @category Cache
 */
export const ports = <E, R>(cache: Layer.Layer<Cache, E, R>): Layer.Layer<Ports, E, Exclude<R, Loads.Loads>> =>
  cache.pipe(Layer.provideMerge(Loads.layer))

/** The cache that keeps nothing, and its loads.
 *
 * @since 0.1.0
 * @category Cache
 */
export const none: Layer.Layer<Ports> = /* @__PURE__ */ ports(CacheNone)
