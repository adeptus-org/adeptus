import { Boolean as Bool, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import type { Cache } from "../../src/core/cache/Cache"
import type { Loads } from "../../src/core/loads/Loads"
import * as Caches from "../../src/cache"
import * as Store from "../../src/core/store/Store"

/** The suite runs with the router's default cache, one that keeps nothing, unless
 * `EFFECT_ROUTER_TEST_CACHE=memory` asks for the memory one: a test that checks what a
 * cache keeps asks for memory itself, and passes in both modes. */
export const testCacheMode = process.env["EFFECT_ROUTER_TEST_CACHE"] === "memory"

/** The cache of a server's request or a web platform, in a test that does not choose one. */
export const testCache: Layer.Layer<Cache | Loads> = Bool.match(testCacheMode, {
  onTrue: () => Store.ports(Caches.memory),
  onFalse: () => Store.none,
})


/** The memory cache, for a test that checks what a cache keeps. */
export const memoryCache: Layer.Layer<Cache | Loads> = Store.ports(Caches.memory)

/** The store over a memory cache, its cache and its loads: what a test of the router's
 * reads through a cache that keeps them provides. */
export const layerMemory: Layer.Layer<Store.Store | Cache | Loads> = Store.layer.pipe(Layer.provideMerge(Store.ports(Caches.memory)))

/** The same over the `KeyValueStore` provided. */
export const storeLayer: Layer.Layer<Store.Store | Cache | Loads, never, KeyValueStore.KeyValueStore> = Store.layer.pipe(Layer.provideMerge(Store.ports(Caches.layer)))
