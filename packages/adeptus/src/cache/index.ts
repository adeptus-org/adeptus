/**
 * Cache Layers for a router. The web platform uses `memory` by default and
 * server requests use `none`. Pass a Layer to `WebRouter.platform({ cache })`,
 * `start(app, { cache })`, `ServerRouter.handler(app, { cache })` or `Store.ports`.
 * The framework provides `Loads` to all cache implementations.
 *
 * - `none` shares concurrent loads and discards their results after the read.
 * - `memory` reuses answers within one mount or request under each read's policy.
 * - `sessionStorage` and `localStorage` also persist eligible answers in the tab's
 *   storage or in the storage every tab of the origin shares.
 * - `storage(layer)` backs the in-memory cache with any `KeyValueStore`.
 *
 * The web platform selects its default here. The router core depends only on the port.
 */
import { Effect, Layer } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { Cache } from "../core/cache/CachePort"
import * as Loads from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import * as Memory from "./Memory"

export { none } from "../core/cache/Cache"

/** The memory cache, kept besides memory over the `KeyValueStore` provided, and the
 * loads it is read through. */
export const layer: Layer.Layer<Cache, never, KeyValueStore.KeyValueStore | Loads.Loads> =
  Layer.effect(Cache, Effect.flatMap(Loads.Loads, (loads) => Memory.make(() => loads.current()))).pipe(
    // Persistence over the same KeyValueStore, which the versions use directly too.
    Layer.provide(Persistence.layerKvs),
  )

/** The same over the `KeyValueStore` given. */
export const storage = <E, R>(keyValueStore: Layer.Layer<KeyValueStore.KeyValueStore, E, R>): Layer.Layer<Cache, E, R | Loads.Loads> =>
  layer.pipe(Layer.provide(keyValueStore))

/** What is read is kept in memory, for as long as the page or the request lasts. */
export const memory: Layer.Layer<Cache, never, Loads.Loads> = storage(KeyValueStore.layerMemory)

/** A window's own tab storage: outlives a reload, not the tab. */
export const sessionStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  storage(KeyValueStore.layerStorage(() => window.sessionStorage))

/** A window's storage of every tab of its origin, which outlives the browser. */
export const localStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  storage(KeyValueStore.layerStorage(() => window.localStorage))

/** The page's tab storage: outlives a reload, not the tab. */
export const sessionStorage: Layer.Layer<Cache, never, Loads.Loads> =
  /* @__PURE__ */ storage(/* @__PURE__ */ KeyValueStore.layerStorage(() => globalThis.sessionStorage))

/** The page's storage of every tab, which outlives the browser. */
export const localStorage: Layer.Layer<Cache, never, Loads.Loads> =
  /* @__PURE__ */ storage(/* @__PURE__ */ KeyValueStore.layerStorage(() => globalThis.localStorage))

/** A store over a memory cache of its own, and loads of its own, over the
 * `KeyValueStore` provided: what a program that reads the store directly builds. */
export const make: Effect.Effect<Store.StoreShape, never, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence> =
  Effect.gen(function*() {
    const loads = yield* Loads.make
    const cache = yield* Memory.make(() => loads.current())
    return Store.over(cache, loads)
  })
