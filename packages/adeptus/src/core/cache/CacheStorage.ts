/**
 * The cache's storage port: where the framework's cache keeps what outlives its
 * memory, as text by key, and the keys another writer changed. All the cache asks of
 * a storage: versions, locks, contracts, expiry and what a read may reuse are the
 * framework's, layered over it (`@adeptus/core/cache`).
 */
import { Context, Schema } from "effect"
import type { Effect, Option, Scope, Stream } from "effect"
import { DataKey } from "../Ids"

/**
 * A storage refused an operation on a key: its quota, a private window, a closed
 * database. Checked atomic mutations fail without publishing a local value.
 * Best-effort text adapters can keep a local value when persistence fails.
 *
 * @since 0.2.0
 * @category Cache
 */
export class CacheStorageError
  extends /*#__PURE__*/ Schema.TaggedError<CacheStorageError>()("CacheStorageError", {
    key: DataKey,
    operation: /*#__PURE__*/ Schema.Literals(["get", "set", "remove"]),
    cause: /*#__PURE__*/ Schema.Defect(),
  })
{
  override get message() {
    return `The cache's storage could not ${this.operation} ${this.key}`
  }
}

/**
 * What a cache storage does: text by key, read, written and removed, and the keys
 * another writer changed (another tab over the same `localStorage`, another process
 * over the same database), as far as the storage hears of them. Its own writes are not
 * told back: the cache that made them knows. A storage that nobody else writes tells
 * nothing.
 *
 * The keys are the cache's, partitioned by session and by what they keep: a storage
 * keeps them as they are. The text is what the cache wrote, and the cache parses what
 * it reads back with its schemas, so a storage need not trust or check it.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheStorageShape {
  /** The text kept under a key, if any. */
  readonly get: (key: DataKey) => Effect.Effect<Option.Option<string>, CacheStorageError>
  /** Keeps `value` under a key, replacing what was there. */
  readonly set: (key: DataKey, value: string) => Effect.Effect<void, CacheStorageError>
  /** Lets go of what a key keeps. A key that keeps nothing is no error. */
  readonly remove: (key: DataKey) => Effect.Effect<void, CacheStorageError>
  /** Starts listening for the keys another writer changes, and gives them as they come:
   * a key changed once this has run is in the stream, however late it is read. The
   * listening lasts as long as the Scope it runs in. */
  readonly changes: Effect.Effect<Stream.Stream<DataKey>, never, Scope.Scope>
}

/**
 * The storage the framework's cache keeps its entries in, beside memory: the port an
 * adapter implements (`Cache.memoryStorage`, `Cache.keyValueStorage`, or one of the
 * app's own) and `Cache.over` puts the cache on.
 *
 * @example
 * ```ts
 * import { Effect, HashMap, Layer, Ref, Stream } from "effect"
 * import { Store } from "@adeptus/core/advanced"
 * import * as Cache from "@adeptus/core/cache"
 *
 * // A storage of the app's own: text by key, in a Ref.
 * const kept = Layer.effect(
 *   Cache.CacheStorage,
 *   Effect.map(Ref.make(HashMap.empty<Store.DataKey, string>()), (ref) =>
 *     Cache.CacheStorage.of({
 *       get: (key) => Effect.map(Ref.get(ref), HashMap.get(key)),
 *       set: (key, value) => Ref.update(ref, HashMap.set(key, value)),
 *       remove: (key) => Ref.update(ref, HashMap.remove(key)),
 *       changes: Effect.succeed(Stream.empty),
 *     }),
 *   ),
 * )
 *
 * export const cache = Cache.over(kept)
 * ```
 *
 * @since 0.2.0
 * @category Cache
 */
export class CacheStorage
  extends /*#__PURE__*/ Context.Service<CacheStorage, CacheStorageShape>()("adeptus/CacheStorage") {}
