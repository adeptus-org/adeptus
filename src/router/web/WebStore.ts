import { Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as Store from "../core/Store"

/**
 * The router's store over the browser's storages: what `WebRouter.layer({ storage })`
 * chooses from. The store itself is the core's (`Store.layer`, over any
 * `KeyValueStore`); only where it keeps what it holds is the browser's.
 */

/** The tab's: outlives a reload, not the tab. */
export const layerSessionStorage: Layer.Layer<Store.Store> = Store.layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)),
)

/** Every tab's, and outlives the browser. */
export const layerLocalStorage: Layer.Layer<Store.Store> = Store.layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)
