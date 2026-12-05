import { Clock, Context, Effect, Fiber, Layer, Option, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds.
 *
 * A key names a thing, not an address: two routes that show one project under one
 * key (`project:42`) share its value, so a change made on one is what the other
 * shows when Back returns to it.
 *
 * What it holds lives in memory, and behind memory in a `KeyValueStore`, Effect's
 * own, which the Layer chooses: memory only, `sessionStorage` (the tab's, outlives a
 * reload) or `localStorage` (every tab's, outlives the browser). A value is written
 * to the store only when the read names a schema for it, the route's `persist`, so
 * that it can be encoded and decoded again. Every key also has a version there,
 * which grows with each value written: a snapshot that a history entry kept is
 * told apart from what was written after it.
 */
export interface CacheRead {
  readonly data: unknown
  /** `network`: loaded for this read. `cache`: fresh in memory. `stale-cache`: in
   * memory past its time. `stored`: from the store, after a reload or in another
   * tab; loaded again behind it, as anything stale is. */
  readonly source: "network" | "cache" | "stale-cache" | "stored"
}

export type Codec = Schema.Codec<any, any>

export interface DataCacheShape {
  /** What is held, or loads it. One load per key at a time, shared by every read:
   * a reader that stops waiting stops only itself, and the result is kept. Fails
   * with the load's own error; a defect stays a defect. */
  readonly read: (
    key: string,
    options: {
      readonly staleMillis: number
      readonly force: boolean
      readonly load: Effect.Effect<unknown, unknown>
      /** Writes the value to the store too, encoded with this schema. */
      readonly schema?: Codec | undefined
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
  /** Writes a value, as a change made by the app would: every screen showing the
   * key is told, and the store keeps it if it was read with a schema. */
  readonly set: (key: string, data: unknown) => Effect.Effect<void>
  readonly update: (key: string, change: (data: unknown) => unknown) => Effect.Effect<void>
  /** Marks the key stale: the next read draws it and loads it again behind it. */
  readonly invalidate: (key: string) => Effect.Effect<void>
  readonly version: (key: string) => Effect.Effect<number>
  /** Hears every key whose value changed. */
  readonly subscribe: (listener: (key: string) => void) => () => void
}

export class DataCache extends Context.Service<DataCache, DataCacheShape>()("effect-router/DataCache") {}

interface Entry {
  inflight: Fiber.Fiber<unknown, unknown> | null
  value: { readonly data: unknown; readonly at: number } | null
  schema: Codec | null
}

const Stored = Schema.fromJsonString(Schema.Struct({ at: Schema.Number, value: Schema.Unknown }))

export const make: Effect.Effect<DataCacheShape, never, Scope.Scope | KeyValueStore.KeyValueStore> = Effect.gen(
  function*() {
    const scope = yield* Scope.Scope
    const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, "effect-router:")
    const entries = new Map<string, Entry>()
    const listeners = new Set<(key: string) => void>()

    const entryOf = (key: string) => {
      let entry = entries.get(key)
      if (!entry) entries.set(key, entry = { inflight: null, value: null, schema: null })
      return entry
    }
    const tell = (key: string) => {
      for (const listener of listeners) listener(key)
    }

    // The store never fails a read: what it cannot give is what it does not hold.
    const version = (key: string) =>
      store.get(`version:${key}`).pipe(
        Effect.map((raw) => Number(raw ?? 0) || 0),
        Effect.orElseSucceed(() => 0),
      )
    const bump = (key: string) =>
      Effect.flatMap(version(key), (now) => Effect.ignore(store.set(`version:${key}`, String(now + 1))))

    const fromStore = (key: string, schema: Codec) =>
      store.get(`value:${key}`).pipe(
        Effect.flatMap((raw) => raw === undefined ? Effect.succeed(Option.none()) : Schema.decodeUnknownEffect(Stored)(raw).pipe(
          Effect.flatMap(({ at, value }) => Schema.decodeUnknownEffect(schema)(value).pipe(Effect.map((data) => Option.some({ data, at })))),
        )),
        Effect.orElseSucceed(() => Option.none<{ data: unknown; at: number }>()),
      )

    const toStore = (key: string, schema: Codec, data: unknown, at: number) =>
      Schema.encodeUnknownEffect(schema)(data).pipe(
        Effect.flatMap((value) => Schema.encodeEffect(Stored)({ at, value })),
        Effect.flatMap((raw) => store.set(`value:${key}`, raw)),
        Effect.ignore,
      )

    const write = (key: string, data: unknown, at: number) =>
      Effect.gen(function*() {
        const entry = entryOf(key)
        entry.value = { data, at }
        yield* bump(key)
        if (entry.schema) yield* toStore(key, entry.schema, data, at)
        tell(key)
      })

    return {
      read: (key, { force, load, schema, staleMillis }) =>
        Effect.gen(function*() {
          const now = yield* Clock.currentTimeMillis
          const entry = entryOf(key)
          if (schema) entry.schema = schema
          if (!force && !entry.value && !entry.inflight && schema) {
            const stored = yield* fromStore(key, schema)
            if (Option.isSome(stored)) {
              entry.value = stored.value
              return { data: stored.value.data, source: "stored" as const }
            }
          }
          if (!force && entry.value) {
            const stale = now - entry.value.at > staleMillis
            return { data: entry.value.data, source: stale ? "stale-cache" as const : "cache" as const }
          }
          if (force || !entry.inflight) {
            const run = load.pipe(
              Effect.tap((data) => Effect.flatMap(Clock.currentTimeMillis, (at) => write(key, data, at))),
              Effect.ensuring(Effect.sync(() => {
                if (entry.inflight === fiber) entry.inflight = null
              })),
            )
            const fiber: Fiber.Fiber<unknown, unknown> = yield* Effect.forkIn(run, scope)
            entry.inflight = fiber
          }
          const data = yield* Fiber.join(entry.inflight!)
          return { data, source: "network" as const }
        }),
      peek: (key, staleMillis) => {
        const value = entries.get(key)?.value
        return value ? { data: value.data, stale: Date.now() - value.at > staleMillis } : null
      },
      holds: (key, schema) =>
        Effect.suspend(() =>
          entries.get(key)?.value
            ? Effect.succeed(true)
            : schema
            ? Effect.map(fromStore(key, schema), Option.isSome)
            : Effect.succeed(false)
        ),
      seed: (key, data, at) =>
        Effect.gen(function*() {
          const entry = entryOf(key)
          if (entry.value || at < (yield* version(key))) return false
          entry.value = { data, at: 0 }
          return true
        }),
      isCurrent: (key, snapshot) => Effect.map(version(key), (now) => snapshot >= now),
      set: (key, data) => Effect.flatMap(Clock.currentTimeMillis, (at) => write(key, data, at)),
      update: (key, change) =>
        Effect.suspend(() => {
          const value = entries.get(key)?.value
          return value ? Effect.flatMap(Clock.currentTimeMillis, (at) => write(key, change(value.data), at)) : Effect.void
        }),
      invalidate: (key) =>
        Effect.sync(() => {
          const entry = entries.get(key)
          if (entry?.value) entry.value = { data: entry.value.data, at: 0 }
        }),
      version,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    } satisfies DataCacheShape
  },
)

/** The cache over whatever `KeyValueStore` is provided. */
export const layer: Layer.Layer<DataCache, never, KeyValueStore.KeyValueStore> = Layer.effect(DataCache, make)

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
