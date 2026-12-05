import { Clock, Context, Effect, Exit, Fiber, Layer, Option, PrimaryKey, PubSub, Schema, Scope } from "effect"
import { KeyValueStore, Persistable, Persistence } from "effect/persistence"
import type { Freshness } from "./Freshness"

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds.
 *
 * Every key has one writer at a time, and every write a generation. A load records
 * the generation it started at and writes only if nothing was written, expired or
 * invalidated for that key, or for a tag it answers to, in between: a late answer
 * never overwrites a later one. A load is shared by every reader of its key, and
 * goes on when they stop waiting; a forced read joins a load that started after the
 * last write, and starts one otherwise.
 *
 * Behind memory, Effect's `Persistence` over the `KeyValueStore` the Layer chooses
 * (memory, `sessionStorage` or `localStorage`) keeps what a read names a schema for,
 * with the times its response allowed. A value past them is not drawn from there.
 * Each key also has a version there: a token written with every value, which tells
 * a snapshot a history entry kept from whatever was written after it, in this tab or
 * another. A `PubSub` tells of every key whose value changed.
 */
export interface CacheRead {
  readonly data: unknown
  /** `network`: loaded for this read. `cache`: fresh in memory. `stale-cache`: in
   * memory past its time. `stored`: from the store, after a reload or in another
   * tab. The last two are loaded again behind what they show. */
  readonly source: "network" | "cache" | "stale-cache" | "stored"
  /** False when the response said `no-store`: nobody may keep a copy, the history
   * entry included. */
  readonly keep: boolean
}

export type Codec = Schema.Codec<any, any>

export interface ReadOptions {
  readonly staleMillis: number
  readonly force: boolean
  readonly load: Effect.Effect<unknown, unknown>
  /** Keeps the value in the store too, encoded with this schema. */
  readonly schema?: Codec | undefined
  /** Asked once a load ends: what the response said of its timing. */
  readonly freshness?: (() => Freshness | undefined) | undefined
  /** Names the value answers to besides its key, for `expire`. */
  readonly tags?: ((data: unknown) => ReadonlyArray<string>) | undefined
}

export interface DataCacheShape {
  /** What is held, or loads it, once for all who ask at the same time. Fails with
   * the load's own error; a defect stays a defect. */
  readonly read: (key: string, options: ReadOptions) => Effect.Effect<CacheRead, unknown>
  /** What memory holds and may be drawn, without loading or asking the store. */
  readonly peek: (key: string, staleMillis: number) => { readonly data: unknown; readonly stale: boolean } | null
  /** Whether memory has ever held the key: its next load is a revalidation. */
  readonly knows: (key: string) => boolean
  /** Whether a read would find something to draw without loading: in memory, or in the store. */
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  /** Puts a snapshot taken at `version` in memory, stale, if memory holds nothing for
   * the key and nothing has been written since. Says whether it did. */
  readonly seed: (key: string, data: unknown, version: string) => Effect.Effect<boolean>
  /** Whether a snapshot taken at `version` is still the latest value of the key. */
  readonly isCurrent: (key: string, version: string) => Effect.Effect<boolean>
  /** Writes a value, as a change made by the app would. */
  readonly set: (key: string, data: unknown) => Effect.Effect<void>
  readonly update: (key: string, change: (data: unknown) => unknown) => Effect.Effect<void>
  /** Marks the key stale: the next read draws it and loads it again behind it. */
  readonly invalidate: (key: string) => Effect.Effect<void>
  /** The key's current version: a token, "" when none was written. */
  readonly version: (key: string) => Effect.Effect<string>
  /** A change an action has made but the server has not answered yet, shown over the
   * key's value as `id` until it is kept or taken back. Others made meanwhile stay.
   * Only over a value memory holds: a relative change over nothing could count twice. */
  readonly patch: (key: string, id: number, change: (data: unknown) => unknown) => Effect.Effect<boolean>
  readonly unpatch: (key: string, id: number) => Effect.Effect<void>
  /** The change was made: it becomes part of the key's value, until a load replaces it. */
  readonly keep: (key: string, id: number) => Effect.Effect<void>
  /** Makes old every key named, or tagged with a name given, including a load of
   * one still in flight: each is loaded again before it is drawn next. */
  readonly expire: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  /** The keys whose value changes from now on, for as long as the scope lasts. */
  readonly changes: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
}

export class DataCache extends Context.Service<DataCache, DataCacheShape>()("effect-router/DataCache") {}

/** How long the store keeps a value at most, whatever its response said. */
const STORED_FOR_MILLIS = 7 * 24 * 60 * 60 * 1000

const Timed = (schema: Codec) =>
  Schema.Struct({ value: schema, freshUntil: Schema.Number, usableUntil: Schema.Number })

/** A key as `Persistence` wants it: `Persistable`, its value encoded with the read's schema. */
class StoreKey implements Persistable.Persistable<Codec, typeof Schema.Never> {
  constructor(readonly name: string, readonly schema: Codec) {}
  get [Persistable.symbol]() {
    return { success: Timed(this.schema), error: Schema.Never }
  }
  [PrimaryKey.symbol]() {
    return this.name
  }
}

interface Held {
  base: unknown
  data: unknown
  freshUntil: number
  usableUntil: number
}

interface Inflight {
  readonly fiber: Fiber.Fiber<{ data: unknown; keep: boolean }, unknown>
  readonly generation: number
}

const finite = (n: number) => Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER

export const make: Effect.Effect<
  DataCacheShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = Effect.gen(function*() {
  const scope = yield* Scope.Scope
  const versions = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, "effect-router:version:")
  const store = yield* (yield* Persistence.Persistence).make({
    storeId: "effect-router",
    timeToLive: () => STORED_FOR_MILLIS,
  })
  const changed = yield* PubSub.unbounded<string>()

  const held = new Map<string, Held>()
  const inflight = new Map<string, Inflight>()
  const patches = new Map<string, Array<{ readonly id: number; readonly change: (data: unknown) => unknown }>>()
  const tagsOf = new Map<string, ReadonlySet<string>>()
  const schemas = new Map<string, Codec>()
  // Every write, expiry and invalidation of a name (a key or a tag) moves the clock.
  let clock = 0
  const touched = new Map<string, number>()
  const touch = (name: string) => touched.set(name, ++clock)
  const touchedSince = (names: Iterable<string>, since: number) => {
    for (const name of names) if ((touched.get(name) ?? 0) > since) return true
    return false
  }

  const compose = (name: string, base: unknown) =>
    (patches.get(name) ?? []).reduce((data, { change }) => change(data), base)
  const tell = (name: string) => PubSub.publish(changed, name)

  // Versions: a token per write. Another tab's write gives another token, so a
  // snapshot is current only if no write, here or there, came after it.
  const version = (name: string) => versions.get(name).pipe(Effect.map((raw) => raw ?? ""), Effect.orElseSucceed(() => ""))
  const bump = (name: string) =>
    Effect.flatMap(version(name), (now) => {
      const count = Number.parseInt(now, 10) || 0
      const token = `${count + 1}.${Math.random().toString(36).slice(2, 10)}`
      return Effect.ignore(versions.set(name, token))
    })

  const fromStore = (name: string, schema: Codec) =>
    store.get(new StoreKey(name, schema)).pipe(
      Effect.map((exit) => exit && Exit.isSuccess(exit) ? Option.some(exit.value as Held & { value: unknown }) : Option.none()),
      Effect.orElseSucceed(() => Option.none<Held & { value: unknown }>()),
    )
  const toStore = (name: string, value: Held) => {
    const schema = schemas.get(name)
    if (!schema) return Effect.void
    return Effect.ignore(store.set(
      new StoreKey(name, schema),
      Exit.succeed({ value: value.base, freshUntil: finite(value.freshUntil), usableUntil: finite(value.usableUntil) }),
    ))
  }
  const forget = (name: string) =>
    Effect.suspend(() => {
      held.delete(name)
      const schema = schemas.get(name)
      return schema ? Effect.ignore(store.remove(new StoreKey(name, schema))) : Effect.void
    })

  /** A value written: its times, its version, the store, and every screen showing it. */
  const write = (name: string, base: unknown, freshUntil: number, usableUntil: number) =>
    Effect.gen(function*() {
      const value = { base, data: compose(name, base), freshUntil, usableUntil }
      held.set(name, value)
      touch(name)
      yield* bump(name)
      yield* toStore(name, value)
      yield* tell(name)
    })

  /** Runs one load for a key, in the cache's own scope: it outlives its readers. */
  const startLoad = (name: string, options: ReadOptions) =>
    Effect.gen(function*() {
      const generation = clock
      const run = Effect.gen(function*() {
        const data = yield* options.load
        const at = yield* Clock.currentTimeMillis
        const said = options.freshness?.()
        const tags = options.tags?.(data) ?? []
        if (tags.length) tagsOf.set(name, new Set(tags))
        // Written or made old since this load started: its answer is not the latest.
        if (touchedSince([name, ...tags], generation)) {
          const current = held.get(name)
          if (current && (touched.get(name) ?? 0) > generation && current.usableUntil > at) {
            return { data: current.data, keep: true }
          }
          // Made old (an expiry) while in flight: drawn for who waited, never kept as fresh.
          yield* write(name, data, 0, 0)
          return { data: held.get(name)!.data, keep: true }
        }
        if (said && !said.keep) {
          // no-store: for the read that asked, and nobody after it.
          yield* forget(name)
          touch(name)
          yield* bump(name)
          yield* tell(name)
          return { data: compose(name, data), keep: false }
        }
        const freshUntil = at + (said ? said.freshFor : options.staleMillis)
        const usableUntil = said ? freshUntil + said.staleFor : Number.POSITIVE_INFINITY
        yield* write(name, data, freshUntil, usableUntil)
        return { data: held.get(name)!.data, keep: true }
      }).pipe(Effect.ensuring(Effect.sync(() => {
        if (inflight.get(name)?.fiber === fiber) inflight.delete(name)
      })))
      const fiber: Fiber.Fiber<{ data: unknown; keep: boolean }, unknown> = yield* Effect.forkIn(run, scope)
      inflight.set(name, { fiber, generation })
      return fiber
    })

  return {
    read: (name, options) =>
      Effect.gen(function*() {
        if (options.schema) schemas.set(name, options.schema)
        const now = yield* Clock.currentTimeMillis
        const current = held.get(name)
        if (!options.force && current && now <= current.usableUntil) {
          return {
            data: current.data,
            source: now > current.freshUntil ? "stale-cache" as const : "cache" as const,
            keep: true,
          }
        }
        if (!options.force && !current && !inflight.has(name) && options.schema) {
          const stored = yield* fromStore(name, options.schema)
          if (Option.isSome(stored) && now <= stored.value.usableUntil) {
            // Drawn at once, and stale: the caller loads it again behind it.
            const value = { base: stored.value.value, data: compose(name, stored.value.value), freshUntil: 0, usableUntil: stored.value.usableUntil }
            held.set(name, value)
            return { data: value.data, source: "stored" as const, keep: true }
          }
        }
        // A forced read joins a load that started after the last write; any other read
        // joins whatever load is in flight.
        const running = inflight.get(name)
        const fiber = running && (!options.force || running.generation >= (touched.get(name) ?? 0))
          ? running.fiber
          : yield* startLoad(name, options)
        const result = yield* Fiber.join(fiber)
        return { data: result.data, source: "network" as const, keep: result.keep }
      }),
    peek: (name) => {
      const current = held.get(name)
      const now = Date.now()
      return current && now <= current.usableUntil ? { data: current.data, stale: now > current.freshUntil } : null
    },
    knows: (name) => held.has(name),
    holds: (name, schema) =>
      Effect.suspend(() => {
        const current = held.get(name)
        if (current) return Effect.succeed(Date.now() <= current.usableUntil)
        if (!schema) return Effect.succeed(false)
        return Effect.map(fromStore(name, schema), (stored) => Option.isSome(stored) && Date.now() <= stored.value.usableUntil)
      }),
    seed: (name, data, snapshot) =>
      Effect.gen(function*() {
        if (held.has(name)) return false
        const now = yield* version(name)
        if (now !== "" && now !== snapshot) return false
        held.set(name, { base: data, data: compose(name, data), freshUntil: 0, usableUntil: Number.POSITIVE_INFINITY })
        return true
      }),
    isCurrent: (name, snapshot) => Effect.map(version(name), (now) => now === "" || now === snapshot),
    set: (name, data) =>
      Effect.flatMap(Clock.currentTimeMillis, (at) => {
        const current = held.get(name)
        const stale = current ? Math.max(0, current.freshUntil - at) : 0
        return write(name, data, at + stale, current?.usableUntil ?? Number.POSITIVE_INFINITY)
      }),
    update: (name, change) =>
      Effect.suspend(() => {
        const current = held.get(name)
        return current ? write(name, change(current.base), current.freshUntil, current.usableUntil) : Effect.void
      }),
    invalidate: (name) =>
      Effect.sync(() => {
        const current = held.get(name)
        if (current) current.freshUntil = 0
        touch(name)
      }),
    version,
    patch: (name, id, change) =>
      Effect.suspend(() => {
        const current = held.get(name)
        if (!current) return Effect.succeed(false)
        patches.set(name, [...(patches.get(name) ?? []), { id, change }])
        current.data = compose(name, current.base)
        return Effect.as(tell(name), true)
      }),
    unpatch: (name, id) =>
      Effect.suspend(() => {
        const left = (patches.get(name) ?? []).filter((pending) => pending.id !== id)
        if (left.length) patches.set(name, left)
        else patches.delete(name)
        const current = held.get(name)
        if (!current) return Effect.void
        current.data = compose(name, current.base)
        return tell(name)
      }),
    keep: (name, id) =>
      Effect.suspend(() => {
        const pending = (patches.get(name) ?? []).find((patch) => patch.id === id)
        const left = (patches.get(name) ?? []).filter((patch) => patch.id !== id)
        if (left.length) patches.set(name, left)
        else patches.delete(name)
        const current = held.get(name)
        if (!current || !pending) return Effect.void
        // A write: a load that started before the change was made may not undo it.
        return write(name, pending.change(current.base), current.freshUntil, current.usableUntil)
      }),
    expire: (names) =>
      Effect.gen(function*() {
        const wanted = new Set(names)
        for (const name of wanted) touch(name)
        const hit = [...new Set([...held.keys(), ...inflight.keys()])].filter((name) =>
          wanted.has(name) || [...(tagsOf.get(name) ?? [])].some((tag) => wanted.has(tag)) ||
          [...wanted].some((given) => name.startsWith(`${given}#`))
        )
        for (const name of hit) {
          touch(name)
          const current = held.get(name)
          if (current) {
            current.freshUntil = 0
            current.usableUntil = 0
          }
          yield* bump(name)
          const schema = schemas.get(name)
          if (schema) yield* Effect.ignore(store.remove(new StoreKey(name, schema)))
        }
        return hit
      }),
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
