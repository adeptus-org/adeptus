import { Cache, Clock, Context, Duration, Effect, Equal, Exit, Hash, Layer, PrimaryKey, PubSub, Schema, Scope } from "effect"
import { KeyValueStore, Persistable, PersistedCache, Persistence } from "effect/persistence"
import type { Freshness } from "./Freshness"

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds.
 *
 * Built on Effect's own pieces:
 * - `Cache` holds each value in memory and runs one load per key at a time, shared
 *   by every reader. When every reader has stopped waiting, the load is
 *   interrupted: that is `Cache`'s rule.
 * - `PersistedCache`, over `Persistence` and a `KeyValueStore`, keeps the value of
 *   a key read with a schema (a route's `persist`), encoded with it, so a reload or
 *   another tab finds it. The `KeyValueStore` is the Layer's choice: memory only,
 *   `sessionStorage` or `localStorage`.
 * - A `PubSub` tells of every key whose value changed.
 *
 * What Effect has no piece for stays here: drawing a stale value while it loads
 * again behind it (a `Cache` drops what has expired), the version of each key that
 * tells an old snapshot in a history entry from what was written after it, and a
 * synchronous look at what memory holds, for the first frame of a screen.
 *
 * A key names a thing, not an address: two routes that show one project under one
 * key (`project:42`) share its value, so a change made on one is what the other
 * shows when Back returns to it.
 */
export interface CacheRead {
  readonly data: unknown
  /** `network`: loaded for this read. `cache`: fresh in memory. `stale-cache`: in
   * memory past its time. `stored`: from the store, after a reload or in another
   * tab. The last two are loaded again behind what they show. */
  readonly source: "network" | "cache" | "stale-cache" | "stored"
}

export type Codec = Schema.Codec<any, any>

export interface DataCacheShape {
  /** What is held, or loads it, once for all who ask at the same time. Fails with
   * the load's own error; a defect stays a defect. */
  readonly read: (
    key: string,
    options: {
      readonly staleMillis: number
      readonly force: boolean
      readonly load: Effect.Effect<unknown, unknown>
      /** Keeps the value in the store too, encoded with this schema. */
      readonly schema?: Codec | undefined
      /** Asked once a load ends: what the response said of its timing. Overrides
       * `staleMillis` for that value, and adds a time after which it is not drawn. */
      readonly freshness?: (() => Freshness | undefined) | undefined
    },
  ) => Effect.Effect<CacheRead, unknown>
  /** What memory holds, without loading or asking the store. */
  readonly peek: (key: string, staleMillis: number) => { readonly data: unknown; readonly stale: boolean } | null
  /** Whether a read would find something without loading: in memory, or in the store. */
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  /** Puts a snapshot taken at `version` in memory, stale, if memory holds nothing for
   * the key and nothing has been written since. Says whether it did. */
  readonly seed: (key: string, data: unknown, version: number) => Effect.Effect<boolean>
  /** Whether a snapshot taken at `version` is still the latest value of the key. */
  readonly isCurrent: (key: string, version: number) => Effect.Effect<boolean>
  /** Writes a value, as a change made by the app would: in memory, in the store if
   * the key has a schema, and told to every screen showing it. */
  readonly set: (key: string, data: unknown) => Effect.Effect<void>
  readonly update: (key: string, change: (data: unknown) => unknown) => Effect.Effect<void>
  /** Marks the key stale: the next read draws it and loads it again behind it. */
  readonly invalidate: (key: string) => Effect.Effect<void>
  readonly version: (key: string) => Effect.Effect<number>
  /** The keys whose value changes from now on, for as long as the scope lasts. */
  readonly changes: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
}

export class DataCache extends Context.Service<DataCache, DataCacheShape>()("effect-router/DataCache") {}

/** How long the store keeps a value it was given. A value older than this is
 * loaded again rather than drawn. */
const STORED_FOR = Duration.days(7)

/**
 * A key as `Cache` and `PersistedCache` want it: equal to another by its name, and
 * `Persistable`, its success encoded with the read's schema. It carries the load it
 * was read with, which is what the caches' lookups run.
 */
class CacheKey implements Persistable.Persistable<Codec, typeof Schema.Unknown>, Equal.Equal {
  constructor(
    readonly name: string,
    readonly load: Effect.Effect<unknown, unknown>,
    readonly schema: Codec | undefined,
  ) {}
  get [Persistable.symbol]() {
    return { success: this.schema ?? Schema.Unknown, error: Schema.Unknown }
  }
  [PrimaryKey.symbol]() {
    return this.name
  }
  [Equal.symbol](that: unknown) {
    return that instanceof CacheKey && that.name === this.name
  }
  [Hash.symbol]() {
    return Hash.string(this.name)
  }
}

/** The store could not be read or written: the load goes to the network instead. */
const isStoreError = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error &&
  (error._tag === "PersistenceError" || error._tag === "SchemaError")

export const make: Effect.Effect<
  DataCacheShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = Effect.gen(function*() {
  const versions = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, "effect-router:version:")
  const persistence = yield* Persistence.Persistence
  const store = yield* persistence.make({ storeId: "effect-router", timeToLive: () => STORED_FOR })
  const changed = yield* PubSub.unbounded<string>()

  // What Effect keeps no account of: when each value in memory was written, the
  // latest value for a synchronous look, the keys each name was read with, and
  // which lookups reached the network rather than the store.
  // `freshUntil`: stale after it. `usableUntil`: not drawn after it, but loaded again.
  const written = new Map<string, { readonly data: unknown; freshUntil: number; usableUntil: number }>()
  const keys = new Map<string, CacheKey>()
  const staleness = new Map<string, number>()
  const loaded = new Set<string>()

  // The store: a key read with a schema is looked up there first. A failure is
  // never stored, so the next read tries again.
  const persisted = yield* PersistedCache.make(
    (key: CacheKey) => Effect.tap(key.load, () => Effect.sync(() => loaded.add(key.name))),
    {
      storeId: "effect-router",
      timeToLive: (exit) => Exit.isSuccess(exit) ? STORED_FOR : Duration.zero,
      // Memory is the cache below: this one only shares a lookup in flight.
      inMemoryTTL: () => Duration.zero,
    },
  )

  // Memory: every key, one load at a time. A value stays until it is replaced; when
  // it is stale is written's to say. A failure is not kept.
  const memory = yield* Cache.makeWith(
    (key: CacheKey) =>
      key.schema
        ? Effect.catch(persisted.get(key), (error) => isStoreError(error) ? key.load : Effect.fail(error))
        : Effect.tap(key.load, () => Effect.sync(() => loaded.add(key.name))),
    { capacity: Number.POSITIVE_INFINITY, timeToLive: (exit) => Exit.isSuccess(exit) ? Duration.infinity : Duration.zero },
  )

  const keyOf = (name: string, load?: Effect.Effect<unknown, unknown>, schema?: Codec) => {
    const known = keys.get(name)
    const key = new CacheKey(name, load ?? known?.load ?? Effect.die(`No load for ${name}`), schema ?? known?.schema)
    keys.set(name, key)
    return key
  }

  // The store never fails a read: what it cannot give is what it does not hold.
  const version = (name: string) =>
    versions.get(name).pipe(Effect.map((raw) => Number(raw ?? 0) || 0), Effect.orElseSucceed(() => 0))
  const bump = (name: string) => Effect.flatMap(version(name), (now) => Effect.ignore(versions.set(name, String(now + 1))))

  /** Notes a value written: how long it is fresh, its version, and every screen showing it. */
  const wrote = (name: string, data: unknown, freshUntil: number, usableUntil = Number.POSITIVE_INFINITY) =>
    Effect.gen(function*() {
      written.set(name, { data, freshUntil, usableUntil })
      yield* bump(name)
      yield* PubSub.publish(changed, name)
    })

  const setValue = (name: string, data: unknown) =>
    Effect.gen(function*() {
      const key = keyOf(name)
      yield* Cache.set(memory, key, data)
      if (key.schema) yield* Effect.ignore(store.set(key, Exit.succeed(data)))
      // Written by the app: as fresh as its key's own time says, which the next read
      // knows; until then, fresh now.
      yield* wrote(name, data, (yield* Clock.currentTimeMillis) + (staleness.get(name) ?? 0))
    })

  return {
    read: (name, { force, freshness, load, schema, staleMillis }) =>
      Effect.gen(function*() {
        const key = keyOf(name, load, schema)
        staleness.set(name, staleMillis)
        const held = written.get(name)
        const now = yield* Clock.currentTimeMillis
        if (!force && held && now <= held.usableUntil) {
          return { data: held.data, source: now > held.freshUntil ? "stale-cache" as const : "cache" as const }
        }
        // Past the time its response allowed it to be used: loaded, and waited for.
        if (!force && held) {
          written.delete(name)
          yield* Cache.invalidate(memory, key)
          if (key.schema) yield* Effect.ignore(persisted.invalidate(key))
        }
        if (force) {
          // Loaded again from the network: neither memory nor the store may answer.
          yield* Cache.invalidate(memory, key)
          if (key.schema) yield* Effect.ignore(persisted.invalidate(key))
        }
        loaded.delete(name)
        const data = yield* Cache.get(memory, key)
        const fromNetwork = loaded.has(name)
        if (fromNetwork) {
          const at = yield* Clock.currentTimeMillis
          const said = freshness?.()
          if (said && !said.keep) {
            // no-store: for the screen that asked, and nobody after it.
            yield* Cache.invalidate(memory, key)
            if (key.schema) yield* Effect.ignore(persisted.invalidate(key))
            yield* PubSub.publish(changed, name)
            return { data, source: "network" as const }
          }
          yield* said
            ? wrote(name, data, at + said.freshFor, at + said.freshFor + said.staleFor)
            : wrote(name, data, at + staleMillis)
        } else if (!written.has(name)) {
          // From the store: stale, so it is drawn and loaded again behind it.
          yield* wrote(name, data, 0)
        }
        return { data, source: fromNetwork ? "network" as const : "stored" as const }
      }),
    peek: (name) => {
      const held = written.get(name)
      const now = Date.now()
      return held && now <= held.usableUntil ? { data: held.data, stale: now > held.freshUntil } : null
    },
    holds: (name, schema) =>
      Effect.suspend(() => {
        if (written.has(name)) return Effect.succeed(true)
        if (!schema) return Effect.succeed(false)
        return store.get(keyOf(name, undefined, schema)).pipe(
          Effect.map((exit) => exit !== undefined && Exit.isSuccess(exit)),
          Effect.orElseSucceed(() => false),
        )
      }),
    seed: (name, data, at) =>
      Effect.gen(function*() {
        if (written.has(name) || at < (yield* version(name))) return false
        yield* Cache.set(memory, keyOf(name), data)
        written.set(name, { data, freshUntil: 0, usableUntil: Number.POSITIVE_INFINITY })
        return true
      }),
    isCurrent: (name, snapshot) => Effect.map(version(name), (now) => snapshot >= now),
    set: setValue,
    update: (name, change) =>
      Effect.suspend(() => {
        const held = written.get(name)
        return held ? setValue(name, change(held.data)) : Effect.void
      }),
    invalidate: (name) =>
      Effect.sync(() => {
        const held = written.get(name)
        if (held) held.freshUntil = 0
      }),
    version,
    changes: PubSub.subscribe(changed),
  } satisfies DataCacheShape
})

/** The cache over whatever `KeyValueStore` is provided. */
export const layer: Layer.Layer<DataCache, never, KeyValueStore.KeyValueStore> = Layer.effect(DataCache, make).pipe(
  // Persistence over the same KeyValueStore, which the versions use directly too.
  Layer.provide(Persistence.layerKvs),
)

/** Nothing outlives the document: the default for tests. */
export const layerMemory: Layer.Layer<DataCache> = layer.pipe(Layer.provide(KeyValueStore.layerMemory))

/** The tab's: outlives a reload, not the tab. */
export const layerSessionStorage: Layer.Layer<DataCache> = layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)),
)

/** Every tab's, and outlives the browser. */
export const layerLocalStorage: Layer.Layer<DataCache> = layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)
