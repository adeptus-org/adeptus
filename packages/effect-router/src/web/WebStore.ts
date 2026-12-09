import { Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import type { Cache } from "../core/Cache"
import type { Loads } from "../core/Loads"
import * as Store from "../core/Store"

/**
 * The memory cache over the browser's storages: what `WebRouter.platform({ storage })`
 * chooses from. The cache itself is the core's (`Store.memory`, over any
 * `KeyValueStore`); only where it keeps what it holds is the browser's.
 */

/** A window's own tab storage: outlives a reload, not the tab. */
export const layerSessionStorageOf = (window: Window): Layer.Layer<Cache | Loads> =>
  Store.memory.pipe(Layer.provide(KeyValueStore.layerStorage(() => window.sessionStorage)))

/** A window's storage of every tab of its origin, which outlives the browser. */
export const layerLocalStorageOf = (window: Window): Layer.Layer<Cache | Loads> =>
  Store.memory.pipe(Layer.provide(KeyValueStore.layerStorage(() => window.localStorage)))

/** The page's tab storage: outlives a reload, not the tab. */
export const layerSessionStorage: Layer.Layer<Cache | Loads> = Store.memory.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)),
)

/** The page's storage of every tab, which outlives the browser. */
export const layerLocalStorage: Layer.Layer<Cache | Loads> = Store.memory.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)
