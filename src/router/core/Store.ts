import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  Layer,
  Option,
  PrimaryKey,
  PubSub,
  Random,
  Ref,
  Schema,
  Scope,
} from "effect"
import { unsafeCoerce } from "./coerce"
import * as KeyedLock from "./KeyedLock"
import { KeyValueStore, Persistable, Persistence } from "effect/persistence"
import type { Freshness } from "./Freshness"

/**
 * The data the app has loaded, by key: the one place that says what the current
 * value of a thing is, for every route that shows it. The router reads through it
 * and knows nothing of how it keeps what it holds.
 *
 * - Loads run in a `FiberMap`, one per key: shared by every reader, and going on
 *   when its readers stop waiting. A forced read joins a load that started after the
 *   key was last written, and replaces it otherwise.
 * - What is held lives in one `Ref`, changed atomically. Every write,
 *   expiry and invalidation moves its clock; a load writes only if neither its key
 *   nor a tag of its data moved since it started, so a late answer never overwrites
 *   a later one.
 * - Behind memory, `Persistence` over the `KeyValueStore` the Layer chooses (memory,
 *   `sessionStorage`, `localStorage`) keeps what a read names a schema for, with the
 *   times its response allowed. Each key also has a version there: a token written
 *   with every value, which tells a snapshot in a history entry from whatever was
 *   written after it, in this tab or another.
 * - A `PubSub` tells of every key whose value changed.
 */
/** Where a read found its value. `network`: loaded for this read. `cache`: fresh in
 * memory. `stale-cache`: in memory past its time. `stored`: from the store, after a
 * reload or in another tab. The last two are loaded again behind what they show. */
export const CacheSource = Schema.Literals(["network", "cache", "stale-cache", "stored"])
export type CacheSource = typeof CacheSource.Type

export const CacheRead = Schema.Struct({
  data: Schema.Unknown,
  source: CacheSource,
  /** False when the response said `no-store`: nobody may keep a copy, the history
   * entry included. */
  keep: Schema.Boolean,
})
export type CacheRead = typeof CacheRead.Type

/** A key's version: a count and a random part, one per write, so two tabs that read
 * the same count still write different versions. "" when none was written. */
export const VersionToken = Schema.String.check(Schema.isPattern(/^(?:\d+\.[0-9a-z-]+)?$/))
export type VersionToken = typeof VersionToken.Type

export type Codec = Schema.Codec<any, any>

declare const CacheKeyType: unique symbol

/**
 * A key that says what its value is: what `set` and `update` take, so a write of the
 * wrong type does not compile. A route gives its own (`route.cacheKey`, and a view's
 * `dataKey`); `Store.key` makes one for anything else. At run time it is the
 * key's name, so it is read and expired as any key is.
 */
export type CacheKey<A> = string & { readonly [CacheKeyType]: (a: A) => A }

/** A key for a value of type `A`. */
export const key = <A>(name: string): CacheKey<A> => unsafeCoerce<CacheKey<A>>(name)

/** How much longer a value is fresh, and may be drawn at all (`null`: as long as
 * nothing replaces it), in milliseconds from when it is told: relative, so two
 * machines' clocks never have to agree. */
export const Lifetime = Schema.Struct({
  freshFor: Schema.Number,
  usableFor: Schema.NullOr(Schema.Number),
})
export type Lifetime = typeof Lifetime.Type

/** A value written to a key that does not fit the schema the key is read with: a
 * bug, since `CacheKey` keeps it from compiling. The write is refused, as a defect. */
export class InvalidCacheWrite extends Schema.TaggedError<InvalidCacheWrite>()("InvalidCacheWrite", {
  key: Schema.String,
  issue: Schema.String,
}) {}

/** How a read goes, as data: how long what it holds is fresh, and whether to load
 * anyway. */
export const ReadTiming = Schema.Struct({
  staleMillis: Schema.Number,
  force: Schema.Boolean,
})
export type ReadTiming = typeof ReadTiming.Type

/** A read: its timing, and what it runs (the load, and what is asked of it once it
 * ends), which are Effects and functions, not data. */
export interface ReadOptions extends ReadTiming {
  readonly load: Effect.Effect<unknown, unknown>
  /** Keeps the value in the store too, encoded with this schema. */
  readonly schema?: Codec | undefined
  /** Asked once a load ends: what the response said of its timing. */
  readonly freshness?: (() => Freshness | undefined) | undefined
  /** Names the value answers to besides its key, for `expire`. */
  readonly tags?: ((data: unknown) => ReadonlyArray<string>) | undefined
}

/**
 * The store, as an Effect service: the tag declares what it does (operations that are
 * Effects, so a schema describes none of them), and `StoreShape` is derived from it.
 * Its Layers say where it keeps what it holds.
 */
export class Store extends Context.Service<Store, {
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
  /** Puts a value as an answer of the network (a server's render shipped it): fresh
   * for `staleMillis`, over whatever memory held, and kept in the storage when a
   * schema is given. */
  readonly adopt: (key: string, data: unknown, options: { readonly lifetime: Lifetime; readonly schema?: Codec | undefined }) => Effect.Effect<void>
  /** How much longer the value held under the key is fresh, and may be drawn at all,
   * from now: what a server's render ships with an entry, so the client keeps the
   * response's own timing (`max-age`, `must-revalidate`), not a definition's. */
  readonly lifetime: (key: string) => Effect.Effect<Lifetime | null>
  /** Whether a snapshot taken at `version` is still the latest value of the key. */
  readonly isCurrent: (key: string, version: string) => Effect.Effect<boolean>
  /** Writes a value, as a change made by the app would. A value that does not fit the
   * schema the key is read with dies with `InvalidCacheWrite`, and nothing is written. */
  readonly set: <A>(key: CacheKey<A>, data: NoInfer<A>) => Effect.Effect<void>
  readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => Effect.Effect<void>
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
  /** Gives each key a new version, for a value it names that is kept elsewhere (a
   * query's entry): a snapshot taken before is no longer current. */
  readonly touch: (names: ReadonlyArray<string>) => Effect.Effect<void>
  /** The keys made old from now on (`expire`, a query's `invalidate`), for as long as
   * the scope lasts: a screen showing one loads it again. */
  readonly expirations: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
  /** The keys whose value changes from now on, for as long as the scope lasts. */
  readonly changes: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
  /** Moves the store to another session: every load under way is interrupted (its
   * answer, however late, is never written), memory is emptied, its changes and its
   * patches dropped, and its storage and versions become the session's own. */
  readonly rotate: (identity: string) => Effect.Effect<void>
}>()("effect-router/Store") {}

/** What the store does: the service's own shape, derived from its tag. */
export type StoreShape = Store["Service"]

// The state -------------------------------------------------------------------

const Held = Schema.Struct({
  /** The value as written. */
  base: Schema.Unknown,
  /** The value with the pending changes over it: what is shown. */
  data: Schema.Unknown,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
})
type Held = typeof Held.Type

interface Patch {
  readonly id: number
  readonly change: (data: unknown) => unknown
}

interface Entry {
  readonly held: Held | undefined
  readonly patches: ReadonlyArray<Patch>
  readonly tags: ReadonlySet<string>
  readonly schema: Codec | undefined
  /** The clock when the load in flight started. */
  readonly loadedFrom: number
}

interface State {
  readonly clock: number
  readonly entries: ReadonlyMap<string, Entry>
  /** When each key or tag was last written, expired or invalidated. */
  readonly touched: ReadonlyMap<string, number>
}

const emptyEntry: Entry = { held: undefined, patches: [], tags: new Set(), schema: undefined, loadedFrom: 0 }

const entryOf = (state: State, name: string): Entry => state.entries.get(name) ?? emptyEntry

const withEntry = (state: State, name: string, change: (entry: Entry) => Entry): State => ({
  ...state,
  entries: new Map(state.entries).set(name, change(entryOf(state, name))),
})

const touching = (state: State, names: Iterable<string>): State => {
  const touched = new Map(state.touched)
  let clock = state.clock
  for (const name of names) touched.set(name, ++clock)
  return { ...state, clock, touched }
}

const touchedSince = (state: State, names: Iterable<string>, since: number) => {
  for (const name of names) if ((state.touched.get(name) ?? 0) > since) return true
  return false
}

const compose = (patches: ReadonlyArray<Patch>, base: unknown) => patches.reduce((data, { change }) => change(data), base)

const holding = (entry: Entry, base: unknown, freshUntil: number, usableUntil: number): Entry => ({
  ...entry,
  held: { base, data: compose(entry.patches, base), freshUntil, usableUntil },
})

/** The patches changed: what is shown is worked out again from what was written. */
const repatched = (entry: Entry, patches: ReadonlyArray<Patch>): Entry => ({
  ...entry,
  patches,
  held: entry.held && { ...entry.held, data: compose(patches, entry.held.base) },
})

// The store -------------------------------------------------------------------

/** How long the store keeps a value at most, whatever its response said. */
const STORED_FOR_MILLIS = 7 * 24 * 60 * 60 * 1000

/** What the store keeps of a key: its value, encoded with the read's schema, and the
 * times its response allowed. */
const Timed = (schema: Codec) => Schema.Struct({ value: schema, freshUntil: Schema.Number, usableUntil: Schema.Number })
const AnyTimed = Timed(Schema.Unknown)
type Timed = typeof AnyTimed.Type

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

/** How many times a load made old in flight starts again before it settles for its answer. */
const MAX_RELOADS = 3

const finite = (n: number) => Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER

const Loaded = CacheRead.mapFields(({ data, keep }) => ({ data, keep }))
type Loaded = typeof Loaded.Type

// The cache -------------------------------------------------------------------

export const make: Effect.Effect<
  StoreShape,
  never,
  Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence
> = Effect.gen(function*() {
  const clock = yield* Clock.Clock
  const random = yield* Random.Random
  const scope = yield* Scope.Scope
  const kvs = yield* KeyValueStore.KeyValueStore
  const persistence = yield* Persistence.Persistence
  // What the store keeps besides memory is the session's: its versions and values live
  // under the identity's own prefix, so another session's are never read as its own.
  // Without an identity (""), the prefixes of a router with no sessions.
  const opened = (identity: string) =>
    persistence.make({
      // A colon would be escaped in the storage's key: a dot keeps it readable.
      storeId: identity === "" ? "effect-router" : `effect-router.${identity}`,
      timeToLive: () => STORED_FOR_MILLIS,
    }).pipe(Effect.provideService(Scope.Scope, scope))
  const prefixed = (identity: string) =>
    KeyValueStore.prefix(kvs, identity === "" ? "effect-router:version:" : `effect-router.${identity}:version:`)
  let versions = prefixed("")
  let store = yield* opened("")
  const changed = yield* PubSub.unbounded<string>()
  const expired = yield* PubSub.unbounded<string>()
  const loads = yield* FiberMap.make<string, Loaded, unknown>()
  const state = yield* Ref.make<State>({ clock: 0, entries: new Map(), touched: new Map() })

  // The clock is the one the store was built with (a `TestClock` in tests): read
  // synchronously, since `peek` draws without running an Effect.
  const now = () => clock.currentTimeMillisUnsafe()
  /** Memory, synchronously: for `peek` and `knows`, which are no Effects. */
  const peekEntry = (name: string) => entryOf(Ref.getUnsafe(state), name)
  /** Memory, as an Effect: what everything else reads. */
  const entryNow = (name: string) => Effect.map(Ref.get(state), (s) => entryOf(s, name))
  /** Marks the load about to start for a key, and says where the clock stood: one step. */
  const markLoad = (name: string) =>
    Ref.modify(state, (s) => [s.clock, withEntry(s, name, (entry) => ({ ...entry, loadedFrom: s.clock }))] as const)
  const tell = (name: string) => PubSub.publish(changed, name)

  // Versions: a token per write. Another tab's write gives another token, so a
  // snapshot is current only if no write, here or there, came after it. The store
  // never fails a read: what it cannot give is what it does not hold.
  const version = (name: string) =>
    versions.get(name).pipe(
      // Written by this tab or another, or by anything else with the same key: decoded.
      Effect.flatMap((raw) => Schema.decodeUnknownEffect(VersionToken)(raw ?? "")),
      Effect.orElseSucceed((): VersionToken => ""),
    )
  const bump = Effect.fnUntraced(function*(name: string) {
    const count = Number.parseInt(yield* version(name), 10) || 0
    yield* Effect.ignore(versions.set(name, `${count + 1}.${random.nextIntUnsafe().toString(36)}`))
  })

  const fromStore = (name: string, schema: Codec) =>
    store.get(new StoreKey(name, schema)).pipe(
      Effect.map((exit) =>
        exit && Exit.isSuccess(exit)
          ? Option.some<Timed>(exit.value)
          : Option.none()
      ),
      Effect.orElseSucceed(() => Option.none()),
    )

  const toStore = Effect.fnUntraced(function*(name: string) {
    const { held, schema } = yield* entryNow(name)
    if (!schema || !held) return
    yield* Effect.ignore(store.set(
      new StoreKey(name, schema),
      Exit.succeed({ value: held.base, freshUntil: finite(held.freshUntil), usableUntil: finite(held.usableUntil) }),
    ))
  })

  const unstore = Effect.fnUntraced(function*(name: string) {
    const { schema } = yield* entryNow(name)
    if (schema) yield* Effect.ignore(store.remove(new StoreKey(name, schema)))
  })

  /** A value written: a new version, then held with its key's clock moved, the store,
   * and every screen showing it told. The version goes first: a write stopped between
   * the two leaves a new version over the old value, which only makes a snapshot of
   * that value look older than it is. The other way round, memory would hold the new
   * value while a snapshot of the old one still passed for current. */
  const write = Effect.fnUntraced(function*(name: string, base: unknown, freshUntil: number, usableUntil: number) {
    yield* bump(name)
    yield* Ref.update(state, (s) =>
      touching(withEntry(s, name, (entry) => holding(entry, base, freshUntil, usableUntil)), [name]))
    yield* toStore(name)
    yield* tell(name)
  })

  /** One load of a key, in the cache's own `FiberMap`: it outlives its readers. What
   * it brings is written only if its key and its tags were left alone meanwhile. */
  const load = Effect.fnUntraced(function*(name: string, options: ReadOptions, from: number, retries = 0): Effect.fn.Return<Loaded, unknown> {
    const data = yield* options.load
    const at = now()
    const said = options.freshness?.()
    const tags = options.tags?.(data) ?? []
    const current = yield* Ref.updateAndGet(
      state,
      (s) => withEntry(s, name, (entry) => ({ ...entry, tags: new Set(tags) })),
    )
    const writtenSince = (current.touched.get(name) ?? 0) > from
    if (said && !said.keep) {
      // no-store, whatever happened meanwhile: this answer is for the read that asked
      // and nobody after it, so it is neither held nor stored, and never kept. A value
      // written since is the app's, and stays.
      const held = entryOf(current, name).held
      if (writtenSince && held && held.usableUntil > at) return { data: held.data, keep: true }
      yield* unstore(name)
      yield* bump(name)
      yield* Ref.update(state, (s) => touching(withEntry(s, name, (entry) => ({ ...entry, held: undefined })), [name]))
      yield* tell(name)
      return { data: compose(entryOf(current, name).patches, data), keep: false }
    }
    if (touchedSince(current, [name, ...tags], from)) {
      const held = entryOf(current, name).held
      // Written since: that write is the latest word, and this answer is dropped.
      if (held && writtenSince && held.usableUntil > at) return { data: held.data, keep: true }
      // Made old while in flight (an `expire`): the server changed after this load
      // asked, so its answer may not have the change. Whoever waits gets a load
      // that starts now; only a key made old again and again settles for the answer
      // it has, and then never as fresh.
      if (retries < MAX_RELOADS) {
        const again = yield* markLoad(name)
        return yield* load(name, options, again, retries + 1)
      }
      yield* write(name, data, 0, 0)
      return { data: (yield* entryNow(name)).held!.data, keep: true }
    }
    if (entryOf(current, name).patches.length > 0 && entryOf(current, name).held) {
      // A change of the app's is pending over the key: the server may have made it
      // already, and this answer would then carry it under the patch that shows it,
      // counting it twice. The answer is not written; the value shown stays, made
      // stale, and the action's own refresh loads it once the change is kept.
      yield* Ref.update(state, (s) =>
        withEntry(s, name, (entry) => ({ ...entry, held: entry.held && { ...entry.held, freshUntil: 0 } })))
      return { data: (yield* entryNow(name)).held!.data, keep: true }
    }
    const freshUntil = at + (said?.freshFor ?? options.staleMillis)
    yield* write(name, data, freshUntil, said ? freshUntil + said.staleFor : Number.POSITIVE_INFINITY)
    return { data: (yield* entryNow(name)).held!.data, keep: true }
  })

  /** Waits for the load of a key. One replaced by a forced read is followed to the
   * load that replaced it. */
  const awaitLoad = (name: string, fiber: Fiber.Fiber<Loaded, unknown>): Effect.Effect<Loaded, unknown> =>
    Effect.flatMap(Fiber.await(fiber), (exit) => {
      if (!Exit.isFailure(exit) || !Cause.hasInterruptsOnly(exit.cause)) return exit
      return Effect.flatMap(FiberMap.get(loads, name), (next) =>
        Option.isSome(next) && next.value !== fiber ? awaitLoad(name, next.value) : exit)
    })

  const read: StoreShape["read"] = Effect.fn("Store.read")(function*(name: string, options: ReadOptions): Effect.fn.Return<CacheRead, unknown> {
    yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
    if (options.schema) yield* Ref.update(state, (s) => withEntry(s, name, (entry) => ({ ...entry, schema: options.schema })))
    const at = now()
    const { held, loadedFrom } = yield* entryNow(name)
    // A key is shared by routes, and held as one of them read it: what memory holds is
    // this read's only if it is of this read's type. Another type is loaded again.
    const fits = !held || !options.schema || Schema.is(Schema.toType(options.schema))(held.data)
    if (!fits && !options.force) return yield* read(name, { ...options, force: true })
    // Fresh, and usable, until those times, not at them: an answer that is stale at once
    // (no-cache) is asked for again on every read, the same millisecond included.
    if (!options.force && held && at < held.usableUntil) {
      return { data: held.data, source: at >= held.freshUntil ? "stale-cache" as const : "cache" as const, keep: true }
    }
    if (!options.force && !held && !(yield* FiberMap.has(loads, name)) && options.schema) {
      const asked = (yield* Ref.get(state)).clock
      const stored = yield* fromStore(name, options.schema)
      if (Option.isSome(stored) && at < stored.value.usableUntil) {
        // Drawn at once, and stale: the caller loads it again behind it. Only if memory
        // still holds nothing and nothing touched the key while the store answered: a
        // value written meanwhile (a `set`) is newer than anything on disk.
        const installed = yield* Ref.modify(state, (s) => {
          if (entryOf(s, name).held || touchedSince(s, [name], asked)) return [null, s] as const
          const next = withEntry(s, name, (entry) => holding(entry, stored.value.value, 0, stored.value.usableUntil))
          return [entryOf(next, name).held!.data, next] as const
        })
        if (installed === null) return yield* read(name, options)
        return { data: installed, source: "stored" as const, keep: true }
      }
    }
    // A forced read joins a load that started after the key was last written; any
    // other read joins whatever load is in flight.
    const running = yield* FiberMap.get(loads, name)
    const writtenAt = (yield* Ref.get(state)).touched.get(name) ?? 0
    const fiber = Option.isSome(running) && (!options.force || loadedFrom >= writtenAt)
      ? running.value
      : yield* Effect.flatMap(markLoad(name), (from) => FiberMap.run(loads, name, load(name, options, from)))
    const result = yield* awaitLoad(name, fiber)
    return { data: result.data, source: "network" as const, keep: result.keep }
  })

  /** A write the app makes must fit the schema its key is read with, if it has one:
   * what is drawn and what is persisted are then always what the route declared. */
  const checked = (name: string, data: unknown) =>
    Effect.flatMap(entryNow(name), ({ schema }) =>
      schema
        ? Schema.decodeUnknownEffect(Schema.toType(schema))(data).pipe(
          Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
          Effect.asVoid,
        )
        : Effect.void)

  // One write of a key at a time: an update reads, works out and writes its value
  // (the version, memory, the storage) as one step, so two at once both count. A
  // key's lock lives while some write holds it or waits for it, and goes after.
  const serially = (yield* KeyedLock.make).withLock

  const setValue = Effect.fn("Store.set")(function*(name: string, data: unknown) {
    yield* checked(name, data)
    const at = now()
    const held = (yield* entryNow(name)).held
    const freshFor = held ? Math.max(0, held.freshUntil - at) : 0
    yield* write(name, data, at + freshFor, held?.usableUntil ?? Number.POSITIVE_INFINITY)
  })

  return {
    read,
    peek: (name) => {
      const held = peekEntry(name).held
      const at = now()
      return held && at < held.usableUntil ? { data: held.data, stale: at >= held.freshUntil } : null
    },
    knows: (name) => peekEntry(name).held !== undefined,
    holds: Effect.fn("Store.holds")(function*(name: string, schema?: Codec) {
      const held = (yield* entryNow(name)).held
      if (held) return now() < held.usableUntil
      if (!schema) return false
      const stored = yield* fromStore(name, schema)
      return Option.isSome(stored) && now() < stored.value.usableUntil
    }),
    seed: Effect.fn("Store.seed")(function*(name: string, data: unknown, snapshot: string) {
      if ((yield* entryNow(name)).held) return false
      const current = yield* version(name)
      if (current !== "" && current !== snapshot) return false
      yield* Ref.update(state, (s) => withEntry(s, name, (entry) => holding(entry, data, 0, Number.POSITIVE_INFINITY)))
      return true
    }),
    adopt: (name, data, options) =>
      serially(name)(Effect.gen(function*() {
        if (options.schema) yield* Ref.update(state, (s) => withEntry(s, name, (entry) => ({ ...entry, schema: options.schema })))
        const at = yield* Clock.currentTimeMillis
        const { freshFor, usableFor } = options.lifetime
        yield* write(name, data, at + freshFor, usableFor === null ? Number.POSITIVE_INFINITY : at + usableFor)
      }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } }))),
    lifetime: Effect.fn("Store.lifetime")(function*(name: string) {
      const held = (yield* entryNow(name)).held
      const at = yield* Clock.currentTimeMillis
      if (!held || at >= held.usableUntil) return null
      return {
        freshFor: Math.max(0, held.freshUntil - at),
        usableFor: Number.isFinite(held.usableUntil) ? held.usableUntil - at : null,
      }
    }),
    isCurrent: (name, snapshot) => Effect.map(version(name), (current) => current === "" || current === snapshot),
    set: (name, data) => serially(name)(setValue(name, data)),
    update: (name, change) =>
      serially(name)(Effect.gen(function*() {
        const held = (yield* entryNow(name)).held
        if (!held) return
        // `update<A>` takes the key's own type; the value held under it is of that type.
        const next = change(unsafeCoerce<never>(held.base))
        yield* checked(name, next)
        yield* write(name, next, held.freshUntil, held.usableUntil)
      }).pipe(Effect.withSpan("Store.update", { attributes: { key: name } }))),
    invalidate: (name) =>
      Ref.update(state, (s) =>
        touching(
          withEntry(s, name, (entry) => ({ ...entry, held: entry.held && { ...entry.held, freshUntil: 0 } })),
          [name],
        )),
    version,
    patch: Effect.fn("Store.patch")(function*(name: string, id: number, change: (data: unknown) => unknown) {
      if (!(yield* entryNow(name)).held) return false
      yield* Ref.update(state, (s) => withEntry(s, name, (entry) => repatched(entry, [...entry.patches, { id, change }])))
      yield* tell(name)
      return true
    }),
    unpatch: Effect.fn("Store.unpatch")(function*(name: string, id: number) {
      yield* Ref.update(
        state,
        (s) => withEntry(s, name, (entry) => repatched(entry, entry.patches.filter((patch) => patch.id !== id))),
      )
      yield* tell(name)
    }),
    keep: Effect.fn("Store.keep")(function*(name: string, id: number) {
      const { held, patches } = yield* entryNow(name)
      const made = patches.find((patch) => patch.id === id)
      yield* Ref.update(
        state,
        (s) => withEntry(s, name, (entry) => repatched(entry, entry.patches.filter((patch) => patch.id !== id))),
      )
      // A write: a load that started before the change was made may not undo it.
      if (held && made) yield* write(name, made.change(held.base), held.freshUntil, held.usableUntil)
    }),
    expire: Effect.fn("Store.expire")(function*(names: ReadonlyArray<string>) {
      const wanted = new Set(names)
      const hit = yield* Ref.modify(state, (s) => {
        // Every key read so far has an entry, a load in flight among them.
        const hits = [...s.entries.keys()].filter((name) =>
          wanted.has(name) || [...entryOf(s, name).tags].some((tag) => wanted.has(tag)) ||
          [...wanted].some((given) => name.startsWith(`${given}#`))
        )
        let next = touching(s, [...wanted, ...hits])
        for (const name of hits) {
          next = withEntry(next, name, (entry) => ({
            ...entry,
            held: entry.held && { ...entry.held, freshUntil: 0, usableUntil: 0 },
          }))
        }
        return [hits, next] as const
      })
      for (const name of hit) {
        yield* bump(name)
        yield* unstore(name)
        yield* PubSub.publish(expired, name)
      }
      return hit
    }),
    touch: (names) => Effect.forEach(names, (name) => serially(name)(bump(name)), { discard: true }),
    rotate: Effect.fn("Store.rotate")(function*(identity: string) {
      yield* FiberMap.clear(loads)
      versions = prefixed(identity)
      store = yield* opened(identity)
      // The clock goes on: anything that compares against it later sees a newer world.
      yield* Ref.update(state, (s) => ({ clock: s.clock + 1, entries: new Map(), touched: new Map() }))
    }),
    expirations: PubSub.subscribe(expired),
    changes: PubSub.subscribe(changed),
  } satisfies StoreShape
})

/** The cache over whatever `KeyValueStore` is provided. */
export const layer: Layer.Layer<Store, never, KeyValueStore.KeyValueStore> = Layer.effect(Store, make).pipe(
  // Persistence over the same KeyValueStore, which the versions use directly too.
  Layer.provide(Persistence.layerKvs),
)

/** Nothing outlives the document: the default for tests. */
export const layerMemory: Layer.Layer<Store> = layer.pipe(Layer.provide(KeyValueStore.layerMemory))

/** The tab's: outlives a reload, not the tab. */
export const layerSessionStorage: Layer.Layer<Store> = layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => sessionStorage)),
)

/** Every tab's, and outlives the browser. */
export const layerLocalStorage: Layer.Layer<Store> = layer.pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)
