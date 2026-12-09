import { Boolean as Bool, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import type { Cache } from "../../src/core/Cache"
import type { Loads } from "../../src/core/Loads"
import * as Store from "../../src/core/Store"

/** The suite runs with the router's default cache, one that keeps nothing, unless
 * `EFFECT_ROUTER_TEST_CACHE=memory` asks for the memory one: a test that checks what a
 * cache keeps asks for memory itself, and passes in both modes. */
export const testCacheMode = process.env["EFFECT_ROUTER_TEST_CACHE"] === "memory"

/** The cache of a server's request or a web platform, in a test that does not choose one. */
export const testCache: Layer.Layer<Cache | Loads> = Bool.match(testCacheMode, {
  onTrue: () => Store.memory.pipe(Layer.provide(KeyValueStore.layerMemory)),
  onFalse: () => Store.none,
})

/** The same, as a web platform's `storage`. */
export const testStorage = Bool.match(testCacheMode, { onTrue: () => "memory" as const, onFalse: () => "none" as const })

/** The memory cache, for a test that checks what a cache keeps. */
export const memoryCache: Layer.Layer<Cache | Loads> = Store.memory.pipe(Layer.provide(KeyValueStore.layerMemory))
