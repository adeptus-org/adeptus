import { Effect, HashMap, Layer, Ref, Stream } from "effect"
import { CacheStorage } from "../../core/cache/CacheStorage"
import type { CacheStorageShape } from "../../core/cache/CacheStorage"
import type { DataKey } from "../../core/Ids"

/** A storage that is only memory: what it keeps lasts as long as its Layer, and
 * nobody else writes it, so it tells no change. */
export const make: Effect.Effect<CacheStorageShape> = /*#__PURE__*/ Effect.map(
  /*#__PURE__*/ Ref.make(HashMap.empty<DataKey, string>()),
  (kept) =>
    CacheStorage.of({
      get: (key) => Effect.map(Ref.get(kept), HashMap.get(key)),
      set: (key, value) => Ref.update(kept, HashMap.set(key, value)),
      remove: (key) => Ref.update(kept, HashMap.remove(key)),
      changes: Effect.succeed(Stream.empty),
    }),
)

export const layer: Layer.Layer<CacheStorage> = /*#__PURE__*/ Layer.effect(CacheStorage, make)
