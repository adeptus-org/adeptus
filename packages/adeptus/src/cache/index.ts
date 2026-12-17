/**
 * Cache Layers for a router. The web platform uses `memory` by default and
 * server requests use `none`. Pass a Layer to `WebRouter.platform({ cache })`,
 * `start(app, { cache })`, `ServerRouter.handler(app, { cache })` or `Store.ports`.
 * The framework provides `Loads` to all of them.
 *
 * - `none` shares concurrent loads and discards their results after the read.
 * - `memory` reuses answers within one mount or request under each read's policy, and
 *   lets go of what nothing has used for five minutes (`memoryWith({ idleTime })`).
 * - `sessionStorage` and `localStorage` also persist eligible answers in the tab's
 *   storage or in the storage every tab of the origin shares.
 * - `over(storage)` keeps them in any `CacheStorage`, the port a storage adapter
 *   implements: text by key, and the keys another writer changed. `storage(layer)`
 *   does so over any Effect `KeyValueStore`. These text adapters provide best-effort
 *   coordination across writers.
 * - `atomic(indexedDB(name))` checks revisions and publishes all changes in a
 *   single transaction across tabs. Use a database dedicated to this cache.
 *
 * Versions, locks, read contracts, expiry and what a read may reuse are the
 * framework's, the same over every storage. The web platform selects its default
 * here. The router core depends only on the `Cache` service.
 */
import { Duration, Effect, Layer, Queue, Stream } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Cache } from "../core/cache/CachePort"
import { CacheStorage } from "../core/cache/CacheStorage"
import * as Loads from "../core/loads/Loads"
import * as Store from "../core/store/Store"
import * as Memory from "./Memory"
import { IDLE_MILLIS } from "./session/Collection"
import type { Retention } from "./session/Inputs"
import * as Atomic from "./storage/Atomic"
import * as KeyValue from "./storage/KeyValue"
import * as InMemory from "./storage/Memory"

export { Cache, none } from "../core/cache/Cache"
export type { CacheKey } from "../core/cache/Cache"
export { CacheStorage, CacheStorageError } from "../core/cache/CacheStorage"
export type { CacheStorageShape } from "../core/cache/CacheStorage"

/** A storage of the platform keeps what memory forgets, for the next document. */
const stored: Retention = { idleMillis: IDLE_MILLIS, forgetsStored: false }

/** The memory cache over the `CacheStorage` provided, and the loads it is read
 * through, keeping what nothing uses as `retention` says. */
const kept = (retention: Retention): Layer.Layer<Cache, never, CacheStorage | Loads.Loads> =>
  Layer.effect(
    Cache,
    Effect.flatMap(Loads.Loads, (loads) => Memory.make(() => loads.current(), retention)),
  )

/** A storage that is only memory: what it keeps lasts as long as its Layer, and nobody
 * else writes it. What `memory` keeps behind its memory.
 *
 * @since 0.2.0
 * @category Cache
 */
export const memoryStorage: Layer.Layer<CacheStorage> = InMemory.layer

/** The storage port over the Effect `KeyValueStore` provided: IndexedDB, a native
 * host's storage or a file only need a `KeyValueStore`. It hears no other writer.
 *
 * @since 0.2.0
 * @category Cache
 */
export const keyValueStorage: Layer.Layer<CacheStorage, never, KeyValueStore.KeyValueStore> = KeyValue.layer

/** The memory cache, kept besides memory in the `CacheStorage` provided, and the
 * loads it is read through. What memory forgets stays in the storage.
 *
 * @since 0.1.0
 * @category Cache
 */
export const layer: Layer.Layer<Cache, never, CacheStorage | Loads.Loads> = kept(stored)

/** The memory cache, kept besides memory in the `CacheStorage` Layer given (the app's
 * own adapter, `keyValueStorage`, `memoryStorage`), and the loads it is read through.
 * What memory forgets stays in the storage; what another writer changed in it, memory
 * lets go of.
 *
 * @example
 * ```ts
 * import { Layer } from "effect"
 * import { KeyValueStore } from "effect/persistence"
 * import { Store } from "@adeptus/core/advanced"
 * import * as Cache from "@adeptus/core/cache"
 *
 * export const ports = Store.ports(
 *   Cache.over(Cache.keyValueStorage.pipe(Layer.provide(KeyValueStore.layerMemory))),
 * )
 * ```
 *
 * @since 0.2.0
 * @category Cache
 */
export const over = <E, R>(storage: Layer.Layer<CacheStorage, E, R>): Layer.Layer<Cache, E, R | Loads.Loads> =>
  layer.pipe(Layer.provide(storage))

/** The memory cache, kept besides memory over the `KeyValueStore` Layer given, and
 * the loads it is read through. What memory forgets stays in the storage.
 *
 * @since 0.1.0
 * @category Cache
 */
export const storage = <E, R>(
  keyValueStore: Layer.Layer<KeyValueStore.KeyValueStore, E, R>,
): Layer.Layer<Cache, E, R | Loads.Loads> => over(keyValueStorage.pipe(Layer.provide(keyValueStore)))

/** What is read is kept in memory, for as long as the page or the request lasts, and
 * let go of once nothing has read, loaded, shown or been built from it for
 * `idleTime`: its value and its version leave memory altogether.
 *
 * @example
 * ```ts
 * import { Store } from "@adeptus/core/advanced"
 * import * as Cache from "@adeptus/core/cache"
 *
 * // The cache and the loads in flight a router reads through.
 * export const ports = Store.ports(Cache.memoryWith({ idleTime: "1 minute" }))
 * ```
 *
 * @since 0.2.0
 * @category Cache
 */
export const memoryWith = (options: { readonly idleTime: Duration.Input }): Layer.Layer<Cache, never, Loads.Loads> =>
  kept({ idleMillis: Duration.toMillis(Duration.fromInputUnsafe(options.idleTime)), forgetsStored: true }).pipe(
    Layer.provide(memoryStorage),
  )

/** What is read is kept in memory, for as long as the page or the request lasts, and
 * let go of once nothing has used it for five minutes.
 *
 * @since 0.1.0
 * @category Cache
 */
export const memory: Layer.Layer<Cache, never, Loads.Loads> = memoryWith({
  idleTime: /*#__PURE__*/ Duration.millis(IDLE_MILLIS),
})

/** A Web Storage of a window as the storage port: its keys another document of the
 * window's origin changed are what the window's `storage` events tell. */
const webStorage = (window: Window, area: (window: Window) => Storage): Layer.Layer<CacheStorage> =>
  Layer.effect(
    CacheStorage,
    Effect.map(KeyValueStore.KeyValueStore, (kvs) =>
      KeyValue.make(
        kvs,
        // The listener is added when this runs, and its keys wait in the queue until
        // the stream reads them: none changed in between is lost.
        Effect.gen(function* () {
          const heard = yield* Queue.unbounded<string>()
          const listener = (event: StorageEvent) => {
            if (event.storageArea === area(window) && event.key !== null) Queue.offerUnsafe(heard, event.key)
          }
          yield* Effect.acquireRelease(
            Effect.sync(() => window.addEventListener("storage", listener)),
            () => Effect.sync(() => window.removeEventListener("storage", listener)),
          )
          return Stream.fromQueue(heard)
        }),
      ),
    ),
  ).pipe(Layer.provide(KeyValueStore.layerStorage(() => area(window))))

/** A window's own tab storage: outlives a reload, not the tab.
 *
 * @since 0.1.0
 * @category Cache
 */
export const sessionStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  over(webStorage(window, (window) => window.sessionStorage))

/** A window's storage of every tab of its origin, which outlives the browser. What
 * another tab writes there, this one's memory lets go of.
 *
 * @since 0.1.0
 * @category Cache
 */
export const localStorageOf = (window: Window): Layer.Layer<Cache, never, Loads.Loads> =>
  over(webStorage(window, (window) => window.localStorage))

/** The page's tab storage: outlives a reload, not the tab.
 *
 * @since 0.1.0
 * @category Cache
 */
export const sessionStorage: Layer.Layer<Cache, never, Loads.Loads> = /* @__PURE__ */ Layer.unwrap(
  /* @__PURE__ */ Effect.sync(() => sessionStorageOf(globalThis.window)),
)

/** The page's storage of every tab, which outlives the browser. What another tab
 * writes there, this one's memory lets go of.
 *
 * @since 0.1.0
 * @category Cache
 */
export const localStorage: Layer.Layer<Cache, never, Loads.Loads> = /* @__PURE__ */ Layer.unwrap(
  /* @__PURE__ */ Effect.sync(() => localStorageOf(globalThis.window)),
)

/** A store over a memory cache of its own, and loads of its own, over the
 * `KeyValueStore` provided: what a program that reads the store directly builds.
 *
 * @since 0.1.0
 * @category Cache
 */
export const make: Effect.Effect<Store.StoreShape, never, Scope.Scope | KeyValueStore.KeyValueStore> =
  /*#__PURE__*/ Effect.gen(function* () {
    const loads = yield* Loads.make
    const cache = yield* Memory.make(() => loads.current(), stored).pipe(
      Effect.provideServiceEffect(
        CacheStorage,
        Effect.map(KeyValueStore.KeyValueStore, (kvs) => KeyValue.make(kvs)),
      ),
    )
    return Store.over(cache, loads)
  })

export { indexedDB } from "./storage/IndexedDB"
export { AtomicStorage, atomicMemory, nextMarker, type AtomicBatch } from "./storage/Atomic"

/**
 * Reuse eligible answers across sessions with atomic conditional publication.
 * A rejected batch never updates the session or its subscribers. The backend
 * reports storage errors separately from conflicts. Use store.mutations.set
 * or store.mutations.update for a boolean acknowledgement. An accepted
 * store.mutations.expire returns Some of the matching local keys. A rejected
 * batch returns None. Publication errors use the Effect error channel.
 * Custom adapters must apply AtomicBatch.advance with nextMarker inside commit.
 *
 * @example
 * ```ts
 * import * as Cache from "@adeptus/core/cache"
 *
 * export const shared = Cache.atomic(Cache.indexedDB("my-app-cache"))
 * ```
 *
 * @since 0.4.0
 * @category Cache
 */
export const atomic = <E, R>(
  storage: Layer.Layer<Atomic.AtomicStorage, E, R>,
): Layer.Layer<Cache, E, R | Loads.Loads> => over(Atomic.adapter.pipe(Layer.provide(storage)))
