/**
 * The cache, as the app sees it: the port (`CachePort`), its keys and lookups, and
 * `none`, the server default that keeps nothing.
 */
import { Layer } from "effect"
import { Cache } from "./CachePort"
import * as None from "./CacheNone"

export * from "./CachePort"
export type { VersionedRead } from "./CacheLookup"
export { Lookup } from "./CacheLookup"
export { contractOf, decodeWith, InvalidCacheWrite, ownerOfRead } from "./CacheKey"
export type { CacheKey } from "./CacheKey"

/** A cache that keeps nothing: every read loads, joined by whoever asks while it
 * runs, and nothing it answers is kept (see `CacheNone`). The server default.
 *
 * @since 0.1.0
 * @category Cache
 */
export const none: Layer.Layer<Cache> = /*#__PURE__*/ Layer.effect(Cache, None.make)
