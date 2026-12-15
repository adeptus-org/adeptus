// The storage port an adapter implements: four members, keyed by `DataKey`, every
// one of them an Effect or a Stream. What building a storage fails with and needs is
// the cache's built over it, and the framework's `Cache` service is no adapter's.
import { Context, Effect, Layer, Schema } from "effect"
import type { Option, Scope, Stream } from "effect"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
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
