import { Effect, Layer, Option, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { CacheStorage, CacheStorageError } from "../../core/cache/CacheStorage"
import type { CacheStorageShape } from "../../core/cache/CacheStorage"
import { DataKey } from "../../core/Ids"

/** The storage port over an Effect `KeyValueStore`: text by key, as it is. A
 * `KeyValueStore` tells nothing of other writers, so the keys they changed are what
 * `elsewhere` hears (a page's `storage` events), or none. */
export const make = (
  kvs: KeyValueStore.KeyValueStore,
  elsewhere: Stream.Stream<string> = Stream.empty,
): CacheStorageShape =>
  CacheStorage.of({
    get: (key) =>
      kvs.get(key).pipe(
        Effect.map(Option.fromUndefinedOr),
        Effect.mapError((cause) => new CacheStorageError({ key, operation: "get", cause })),
      ),
    set: (key, value) =>
      kvs.set(key, value).pipe(Effect.mapError((cause) => new CacheStorageError({ key, operation: "set", cause }))),
    remove: (key) =>
      kvs.remove(key).pipe(Effect.mapError((cause) => new CacheStorageError({ key, operation: "remove", cause }))),
    changes: Stream.map(elsewhere, (key) => DataKey.make(key)),
  })

/** The storage port over the `KeyValueStore` provided. */
export const layer: Layer.Layer<CacheStorage, never, KeyValueStore.KeyValueStore> = /*#__PURE__*/ Layer.effect(
  CacheStorage,
  /*#__PURE__*/ Effect.map(KeyValueStore.KeyValueStore, (kvs) => make(kvs)),
)
