// The storage port an adapter implements: four members, keyed by `DataKey`, every
// one of them an Effect or a Stream. What building a storage fails with and needs is
// the cache's built over it, and the framework's `Cache` service is no adapter's.
import { Context, Effect, Layer, Schema } from "effect"
import type { Option, Scope, Stream } from "effect"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import type { CacheSession } from "../../src/core/cache/CachePort"
import type { Loads } from "../../src/core/loads/Loads"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

export const members: Same<keyof Cache.CacheStorageShape, "get" | "set" | "remove" | "changes"> = true
export const reads: Same<
  Cache.CacheStorageShape["get"],
  (key: Store.DataKey) => Effect.Effect<Option.Option<string>, Cache.CacheStorageError>
> = true
// Listening is a scoped Effect: it starts when it runs, so no change is missed before
// the stream is read.
export const hears: Same<
  Cache.CacheStorageShape["changes"],
  Effect.Effect<Stream.Stream<Store.DataKey>, never, Scope.Scope>
> = true

export const plainStringIsNoKey = (storage: Cache.CacheStorageShape) =>
  // @ts-expect-error A key of the storage is a `DataKey`, not any string.
  storage.get("adeptus:posts")

class StorageDown extends Schema.TaggedError<StorageDown>()("StorageDown", {}) {}
class Database extends Context.Service<Database, { readonly url: string }>()("types/Database") {}
const own: Layer.Layer<Cache.CacheStorage, StorageDown, Database> = Layer.effect(
  Cache.CacheStorage,
  Effect.flatMap(Database, () => Effect.fail(new StorageDown())),
)
export const over: Layer.Layer<Cache.Cache, StorageDown, Database | Loads> = Cache.over(own)
export const overNeedsItsStorage: Same<Layer.Services<typeof over>, Database | Loads> = true

// The cache an app builds over a storage is the framework's: the module offers no
// shape of it to implement.
// @ts-expect-error `CacheShape` is not part of `@adeptus/core/cache` any more.
export type NoShape = Cache.CacheShape

export const conditional: Same<
  Cache.AtomicStorage["Service"]["commit"],
  (batch: Cache.AtomicBatch) => Effect.Effect<boolean, Cache.CacheStorageError>
> = true
const transactional: Layer.Layer<Cache.AtomicStorage, StorageDown, Database> = Layer.effect(
  Cache.AtomicStorage,
  Effect.flatMap(Database, () => Effect.fail(new StorageDown())),
)
export const shared: Layer.Layer<Cache.Cache, StorageDown, Database | Loads> = Cache.atomic(transactional)
export const browser: Layer.Layer<Cache.Cache, Cache.CacheStorageError, Loads> = Cache.atomic(Cache.indexedDB("cache"))
// @ts-expect-error A text storage has no atomic commit.
export const unsupported = Cache.atomic(Cache.memoryStorage)

export const deliveryOnly: Same<CacheSession["deliveryOnly"], true | undefined> = true

export const marker: Same<Cache.AtomicBatch["advance"], Store.DataKey | undefined> = true
export const expiryResult: Same<
  ReturnType<Store.StoreShape["mutations"]["expire"]>,
  Effect.Effect<Option.Option<ReadonlyArray<string>>, Cache.CacheStorageError>
> = true
export const checked = (store: Store.StoreShape) => {
  const key = Store.key("lesson", Schema.String)
  // @ts-expect-error Checked updates preserve the key's schema.
  store.mutations.update(key, () => 123)
  // @ts-expect-error Checked writes require a string for this key.
  store.mutations.set(key, 123)
  return store.mutations.update(key, (value) => value.toUpperCase())
}
export const result: Same<ReturnType<typeof checked>, Effect.Effect<boolean, Cache.CacheStorageError>> = true
