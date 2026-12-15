/**
 * Cache Layers for a router. The web platform uses `memory` by default and
 * server requests use `none`. Pass a Layer to `WebRouter.platform({ cache })`,
 * `start(app, { cache })`, `ServerRouter.handler(app, { cache })` or `Store.ports`.
 * The framework provides `Loads` to all cache implementations.
 *
 * - `none` shares concurrent loads and discards their results after the read.
 * - `memory` reuses answers within one mount or request under each read's policy, and
 *   lets go of what nothing has used for five minutes (`memoryWith({ idleTime })`).
 * - `sessionStorage` and `localStorage` also persist eligible answers in the tab's
 *   storage or in the storage every tab of the origin shares.
 * - `storage(layer)` backs the in-memory cache with any `KeyValueStore`.
 *
 * The web platform selects its default here. The router core depends only on the port.
 */
import { Duration, Effect, Layer } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { Cache } from "../core/cache/CachePort"
import * as Loads from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import * as Memory from "./Memory"
import { IDLE_MILLIS } from "./session/Collection"
import type { Retention } from "./session/Inputs"

// The port itself, for an adapter of its own: `Cache`, the shape it implements and its keys.
export * from "../core/cache/Cache"

/** A storage of the platform keeps what memory forgets, for the next document. */
const stored: Retention = { idleMillis: IDLE_MILLIS, forgetsStored: false }

/** The memory cache, kept besides memory over the `KeyValueStore` provided, and the
 * loads it is read through, keeping what nothing uses as `retention` says. */
const kept = (retention: Retention): Layer.Layer<Cache, never, KeyValueStore.KeyValueStore | Loads.Loads> =>
  Layer.effect(
    Cache,
    Effect.flatMap(Loads.Loads, (loads) => Memory.make(() => loads.current(), retention)),
  ).pipe(
    // Persistence over the same KeyValueStore, which the versions use directly too.
    Layer.provide(Persistence.layerKvs),
  )

/** The memory cache, kept besides memory over the `KeyValueStore` provided, and the
 * loads it is read through. What memory forgets stays in the storage.
 *
 * @since 0.1.0
 * @category Cache
 */
export const layer: Layer.Layer<Cache, never, KeyValueStore.KeyValueStore | Loads.Loads> = kept(stored)

/** The memory cache, kept besides memory over the `KeyValueStore` Layer given, and
 * the loads it is read through. What memory forgets stays in the storage.
 *
 * @since 0.1.0
 * @category Cache
 */
export const storage = <E, R>(
  keyValueStore: Layer.Layer<KeyValueStore.KeyValueStore, E, R>,
): Layer.Layer<Cache, E, R | Loads.Loads> => layer.pipe(Layer.provide(keyValueStore))

/** What is read is kept in memory, for as long as the page or the request lasts, and
 * let go of once nothing has read, loaded, shown or been built from it for
 * `idleTime`: its value and its version leave memory altogether.
 *
 * @example
 * ```ts
 * import { Store } from "@adeptus/core/advanced"
 * import * as Cache from "@adeptus/core/cache"
 *
 * // The cache and the loads in flight a router reads through.
 * export const ports = Store.ports(Cache.memoryWith({ idleTime: "1 minute" }))
 * ```
 *
 * @since 0.2.0
 * @category Cache
 */
export const memoryWith = (options: { readonly idleTime: Duration.Input }): Layer.Layer<Cache, never, Loads.Loads> =>
  kept({ idleMillis: Duration.toMillis(Duration.fromInputUnsafe(options.idleTime)), forgetsStored: true }).pipe(
    Layer.provide(KeyValueStore.layerMemory),
  )

/** What is read is kept in memory, for as long as the page or the request lasts, and
 * let go of once nothing has used it for five minutes.
 *
 * @since 0.1.0
 * @category Cache
 */
export const memory: Layer.Layer<Cache, never, Loads.Loads> = memoryWith({
  idleTime: /*#__PURE__*/ Duration.millis(IDLE_MILLIS),
})

/** A window's own tab storage: outlives a reload, not the tab.
 *
 * @since 0.1.0
 * @category Cache
 */
export const sessionStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  storage(KeyValueStore.layerStorage(() => window.sessionStorage))

/** A window's storage of every tab of its origin, which outlives the browser.
 *
 * @since 0.1.0
 * @category Cache
 */
export const localStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  storage(KeyValueStore.layerStorage(() => window.localStorage))

/** The page's tab storage: outlives a reload, not the tab.
 *
 * @since 0.1.0
 * @category Cache
 */
export const sessionStorage: Layer.Layer<Cache, never, Loads.Loads> = /* @__PURE__ */ storage(
  /* @__PURE__ */ KeyValueStore.layerStorage(() => globalThis.sessionStorage),
)

/** The page's storage of every tab, which outlives the browser.
 *
 * @since 0.1.0
 * @category Cache
 */
export const localStorage: Layer.Layer<Cache, never, Loads.Loads> = /* @__PURE__ */ storage(
  /* @__PURE__ */ KeyValueStore.layerStorage(() => globalThis.localStorage),
)

/** A store over a memory cache of its own, and loads of its own, over the
 * `KeyValueStore` provided: what a program that reads the store directly builds.
 *
 * @since 0.1.0
 * @category Cache
 */
export const make: Effect.Effect<
  Store.StoreShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = /*#__PURE__*/ Effect.gen(function* () {
  const loads = yield* Loads.make
  const cache = yield* Memory.make(() => loads.current(), stored)
  return Store.over(cache, loads)
})
