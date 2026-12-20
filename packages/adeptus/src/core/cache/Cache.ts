/**
 * The cache, as the router reads it: the `Cache` service the framework builds (over a
 * `CacheStorage`, or keeping nothing), its keys and lookups, and `none`, the server
 * default that keeps nothing.
 */
import { Layer } from "effect"
import { Cache } from "./CachePort"
import * as None from "./CacheNone"

export * from "./CachePort"
export type { VersionedRead } from "./CacheLookup"
export { Lookup } from "./CacheLookup"
export type { CacheKey } from "./CacheKey"

/** The server default. Independent reads share work in flight, but no values
 * are retained between reads. A key's revision still tracks invalidation.
 *
 * @since 0.1.0
 * @category Cache
 */
export const none: Layer.Layer<Cache> = /*#__PURE__*/ Layer.effect(Cache, None.make)
