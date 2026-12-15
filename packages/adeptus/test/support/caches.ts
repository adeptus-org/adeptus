import { Effect, Layer } from "effect"
import type { Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import type { CacheSession, CacheShape } from "../../src/core/cache/Cache"
import * as Loads from "../../src/core/loads/Loads"
import * as Store from "../../src/core/store/Store"
import * as Memory from "../../src/cache/Memory"

/** A store over the memory cache, as `change` leaves it: a test's way to watch or
 * hold what the router asks of its cache. */
export const memoryWith = (
  change: (cache: CacheShape) => CacheShape,
): Effect.Effect<Store.StoreShape, never, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence> =>
  Effect.gen(function* () {
    const loads = yield* Loads.make
    const cache = yield* Memory.make(() => loads.current(), { idleMillis: 5 * 60 * 1_000, forgetsStored: false })
    return Store.over(change(cache), loads)
  })

/** The same, as the Layer of the store, its cache and its loads, over memory alone. */
export const layerMemoryWith = (change: (cache: CacheShape) => CacheShape) =>
  Layer.effectContext(Effect.map(memoryWith(change), Store.context)).pipe(
    Layer.provide(Persistence.layerKvs),
    Layer.provide(KeyValueStore.layerMemory),
  )

/** A cache whose every read session is changed by `change`. */
export const sessions =
  (change: (session: CacheSession) => CacheSession) =>
  (cache: CacheShape): CacheShape => ({
    ...cache,
    current: () => change(cache.current()),
  })
