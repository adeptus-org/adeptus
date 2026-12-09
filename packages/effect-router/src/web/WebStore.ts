import { Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as Store from "../core/Store"

/**
 * The router's store over the browser's storages: what `WebRouter.platform({ storage })`
 * chooses from. The store itself is the core's (`Store.layer`, over any
 * `KeyValueStore`); only where it keeps what it holds is the browser's.
 */

/** A window's own tab storage: outlives a reload, not the tab. */
export const layerSessionStorageOf = (window: Window): Layer.Layer<Store.Store> =>
  Store.layer.pipe(Layer.provide(KeyValueStore.layerStorage(() => window.sessionStorage)))

/** A window's storage of every tab of its origin, which outlives the browser. */
export const layerLocalStorageOf = (window: Window): Layer.Layer<Store.Store> =>
  Store.layer.pipe(Layer.provide(KeyValueStore.layerStorage(() => window.localStorage)))

/** The page's tab storage: outlives a reload, not the tab. */
export const layerSessionStorage: Layer.Layer<Store.Store> = Store.layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)),
)

/** The page's storage of every tab, which outlives the browser. */
export const layerLocalStorage: Layer.Layer<Store.Store> = Store.layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)
