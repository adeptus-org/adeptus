import {
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  HashMap,
  Layer,
  Option,
  PrimaryKey,
  PubSub,
  Random,
  Ref,
  Result,
  Schema,
  Scope,
  Semaphore,
  TxReentrantLock,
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

export type Codec = Schema.Codec<unknown, unknown>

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

/** A committed value's version and absolute reuse deadline on this device. */
export const SnapshotStamp = Schema.Struct({
  version: VersionToken,
  usableUntil: Schema.NullOr(Schema.Number),
  epochs: Schema.Record(Schema.String, VersionToken),
})
export type SnapshotStamp = typeof SnapshotStamp.Type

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
  readonly freshness?: (() => Option.Option<Freshness>) | undefined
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
   * the load's own error; a defect stays a defect. Its error is `unknown` and not the
   * `E` of the `load` given: a load is shared, so a reader may be handed the failure
   * of the load another reader of the key started, which is typed by that reader's. */
  readonly read: (key: string, options: ReadOptions) => Effect.Effect<CacheRead, unknown>
  /** What memory holds and may be drawn, without loading or asking the store. */
  readonly peek: (key: string, staleMillis: number) => { readonly data: unknown; readonly stale: boolean } | null
  /** Whether memory remembers a previous value: its next load is a revalidation. */
  readonly knows: (key: string) => boolean
  /** Whether a read would find something to draw without loading: in memory, or in the store. */
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  /** Captures the version and deadline belonging to this exact committed value. */
  readonly snapshot: (key: string, data: unknown) => SnapshotStamp | null
  /** Restores a usable snapshot only when its version and expiry tags are still current. */
  readonly seed: (key: string, data: unknown, version: string, stamp?: Partial<SnapshotStamp>, tags?: ReadonlyArray<string>) => Effect.Effect<boolean>
  /** Puts a value as an answer of the network (a server's render shipped it): fresh
   * for `staleMillis`, over whatever memory held, and kept in the storage when a
   * schema is given. */
  readonly adopt: (key: string, data: unknown, options: { readonly lifetime: Lifetime; readonly schema?: Codec | undefined; readonly tags?: ReadonlyArray<string>; readonly ifVersion?: string }) => Effect.Effect<void>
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
  /** What a key's value was built from: the keys its load read, each at the version
   * it read. Said again by each load of it (empty as one starts). When one of them
   * changes or is made old after that, the key is made old too (and whatever was
   * built from it, in turn): a screen showing it loads it again, and what did not
   * change comes from memory. A key made old forgets what it was built from until it
   * loads again, so keys that read each other never expire each other for ever. */
  readonly dependOn: (key: string, reads: ReadonlyMap<string, string>) => Effect.Effect<void>
  /** The keys a key's value was built from, as its last load said: what a server's
   * render ships with it, so the client's store knows it too. */
  readonly dependencies: (key: string) => Effect.Effect<ReadonlyArray<string>>
  /** Gives each key a new version, for a value it names that is kept elsewhere (a
   * query's entry): a snapshot taken before is no longer current. */
  readonly touch: (names: ReadonlyArray<string>) => Effect.Effect<void>
  /** The keys made old from now on (`expire`, a query's `invalidate`), for as long as
   * the scope lasts: a screen showing one loads it again. */
  readonly expirations: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
  /** Keeps entries visible to a consumer while its scope is open. */
  readonly retainWhile: (holds: (key: string) => boolean) => Effect.Effect<void, never, Scope.Scope>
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
  version: VersionToken,
  epochs: SnapshotStamp.fields.epochs,
})
type Held = typeof Held.Type

interface Patch {
  readonly id: number
  readonly change: (data: unknown) => unknown
  readonly confirmed?: boolean
}

interface Entry {
  readonly known: boolean
  readonly held: Held | undefined
  readonly patches: ReadonlyArray<Patch>
  readonly tags: ReadonlySet<string>
  readonly schema: Codec | undefined
  /** The clock when the load in flight started. */
  readonly loadedFrom: number
}

interface State {
  readonly clock: number
  readonly entries: HashMap.HashMap<string, Entry>
  /** When each key or tag was last written, expired or invalidated. */
  readonly touched: HashMap.HashMap<string, number>
}

const emptyEntry: Entry = { known: false, held: undefined, patches: [], tags: new Set(), schema: undefined, loadedFrom: 0 }

const entryOf = (state: State, name: string): Entry => Option.getOrElse(HashMap.get(state.entries, name), () => emptyEntry)

const withEntry = (state: State, name: string, change: (entry: Entry) => Entry): State => ({
  ...state,
  entries: HashMap.set(state.entries, name, change(entryOf(state, name))),
})

const touching = (state: State, names: Iterable<string>): State => {
  let touched = state.touched
  let clock = state.clock
  for (const name of names) touched = HashMap.set(touched, name, ++clock)
  return { ...state, clock, touched }
}

const touchedSince = (state: State, names: Iterable<string>, since: number) => {
  for (const name of names) if (Option.getOrElse(HashMap.get(state.touched, name), () => 0) > since) return true
  return false
}

const compose = (patches: ReadonlyArray<Patch>, base: unknown) => patches.reduce((data, { change }) => change(data), base)

const holding = (entry: Entry, base: unknown, freshUntil: number, usableUntil: number, version: string, epochs: SnapshotStamp["epochs"]): Entry => ({
  ...entry,
  known: true,
  held: { base, data: compose(entry.patches, base), freshUntil, usableUntil, version, epochs },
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
const Timed = (schema: Codec) => Schema.Struct({
  value: schema,
  freshUntil: Schema.Number,
  usableUntil: Schema.Number,
  version: Schema.optional(VersionToken),
  epochs: Schema.optional(SnapshotStamp.fields.epochs),
  tags: Schema.optional(Schema.Array(Schema.String)),
})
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
  const consumers = new Set<(key: string) => boolean>()
  const changed = yield* PubSub.unbounded<string>()
  const expired = yield* PubSub.unbounded<string>()
  const open = (identity: string) => Effect.gen(function*() {
    const generationScope = yield* Scope.Scope
    const prefix = identity === "" ? "effect-router" : `effect-router.${identity}`
    const versions = KeyValueStore.prefix(kvs, `${prefix}:version:`)
    const expiryVersions = KeyValueStore.prefix(kvs, `${prefix}:expiry:`)
    const store = yield* persistence.make({ storeId: prefix, timeToLive: () => STORED_FOR_MILLIS })
    const loads = yield* FiberMap.make<string, Loaded, unknown>()
    const state = yield* Ref.make<State>({ clock: 0, entries: HashMap.empty(), touched: HashMap.empty() })

    // The clock is the one the store was built with (a `TestClock` in tests): read
    // synchronously, since `peek` draws without running an Effect.
    const now = () => clock.currentTimeMillisUnsafe()
    const idleMillis = 5 * 60 * 1_000
    const access = new Map<string, number>()
    const readers = new Map<string, number>()
    const used = (name: string) => access.set(name, now())
    const locks = yield* KeyedLock.make
    // Different keys can commit together. Tag expiry takes exclusive access to the
    // commit phase so that even a new entry cannot slip into a batch midway.
    const commits = yield* TxReentrantLock.make()
    const serially = (name: string) => <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      locks.withLock(name)(TxReentrantLock.withReadLock(commits, effect))
    const collect = Effect.gen(function*() {
      const at = now()
      // Where the clock stood before the checks below. They yield, so a read, a load or
      // a write may start after them: its clock is at least this one, and every touch
      // it may need (later than its start) is later than this, so it is kept.
      const watermark = (yield* Ref.get(state)).clock
      const busy = new Set(yield* locks.held)
      const canForgetTouches = readers.size === 0 && (yield* FiberMap.size(loads)) === 0 && busy.size === 0
      yield* Ref.update(state, (s) => {
        const entries = HashMap.filter(s.entries, (entry, key) => {
          if (entry.patches.length || readers.has(key) || busy.has(key) || FiberMap.hasUnsafe(loads, key) || at - (access.get(key) ?? 0) < idleMillis) return true
          for (const holds of consumers) if (holds(key)) return true
          access.delete(key)
          return false
        })
        for (const key of access.keys()) if (!HashMap.has(entries, key) && !busy.has(key)) access.delete(key)
        return { ...s, entries, touched: canForgetTouches ? HashMap.filter(s.touched, (at) => at > watermark) : s.touched }
      })
    })
    yield* Effect.forkIn(Effect.forever(Effect.andThen(Effect.sleep(idleMillis), collect)), generationScope)

    // What each key was built from, and the version of each it read.
    const builtFrom = yield* Ref.make(HashMap.empty<string, ReadonlyMap<string, string>>())
    /** Memory, synchronously: for `peek` and `knows`, which are no Effects. */
    const peekEntry = (name: string) => entryOf(Ref.getUnsafe(state), name)
    /** Memory, as an Effect: what everything else reads. */
    const entryNow = (name: string) => Effect.map(Ref.get(state), (s) => entryOf(s, name))
    /** Marks the load about to start for a key, and says where the clock stood: one step. */
    const markLoad = (name: string) =>
      Ref.modify(state, (s) => [s.clock, withEntry(s, name, (entry) => ({ ...entry, loadedFrom: s.clock }))] as const)
    const tell = (name: string) => Effect.suspend(() => generationScope.state._tag === "Closed" ? Effect.void : PubSub.publish(changed, name))

    // Versions: a token per write. Another tab's write gives another token, so a
    // snapshot is current only if no write, here or there, came after it. The store
    // never fails a read: what it cannot give is what it does not hold.
    const version = (name: string) =>
      versions.get(name).pipe(
        // Written by this tab or another, or by anything else with the same key: decoded.
        Effect.flatMap((raw) => Schema.decodeUnknownEffect(VersionToken)(raw ?? "")),
        Effect.orElseSucceed((): VersionToken => ""),
      )
    const nextToken = (previous: string) => `${(Number.parseInt(previous, 10) || 0) + 1}.${random.nextIntUnsafe().toString(36)}`
    const nextVersion = (name: string) => Effect.map(version(name), nextToken)
    // The storage may refuse a write (its quota, a private window): memory still holds
    // the value, so the cache goes on, and the log says what was not kept.
    const unkept = (message: string) => Effect.ignore({ log: "Warn", message })
    const setVersion = (name: string, token: string) =>
      versions.set(name, token).pipe(unkept("A key's version could not be written to the storage"))

    const dependencies = (name: string, tags: Iterable<string>) => {
      const names = new Set([name, ...tags])
      for (let i = name.indexOf("#"); i >= 0; i = name.indexOf("#", i + 1)) names.add(name.slice(0, i))
      return names
    }

    const epoch = (name: string) =>
      expiryVersions.get(name).pipe(Effect.map((value) => value ?? ""), Effect.orElseSucceed(() => ""))
    const epochsOf = (names: Iterable<string>) =>
      Effect.map(Effect.forEach(names, (name) => Effect.map(epoch(name), (v) => [name, v] as const)), Object.fromEntries)
    const currentEpochs = Effect.fnUntraced(function*(name: string, tags: Iterable<string>, stamps: SnapshotStamp["epochs"]) {
      for (const key of dependencies(name, tags)) {
        if ((yield* epoch(key)) !== (Object.hasOwn(stamps, key) ? stamps[key] : "")) return false
      }
      return true
    })

    const fromStore = Effect.fnUntraced(function*(name: string, schema: Codec, tagsOf?: ReadOptions["tags"]) {
      const exit = yield* store.get(new StoreKey(name, schema)).pipe(Effect.orElseSucceed(() => undefined))
      if (!exit || !Exit.isSuccess(exit)) return Option.none<Timed>()
      const saved: Timed = exit.value
      if (!(yield* currentEpochs(name, saved.tags ?? tagsOf?.(saved.value) ?? [], saved.epochs ?? {}))) return Option.none<Timed>()
      if (saved.version !== undefined && (yield* version(name)) !== saved.version) return Option.none<Timed>()
      return Option.some(saved)
    })

    const unstore = (name: string) =>
      store.remove(new StoreKey(name, Schema.Unknown)).pipe(unkept("A key could not be removed from the storage"))

    const write = Effect.fn("Store.write")(function*(
      name: string, base: unknown, freshUntil: number, usableUntil: number,
      update: (entry: Entry) => Entry = (entry) => entry,
    ) {
      used(name)
      const entry = update(yield* entryNow(name))
      const stamps = yield* epochsOf(dependencies(name, entry.tags))
      const token = yield* nextVersion(name)
      // App codecs can suspend indefinitely. Run them before the first external
      // write, with the same JSON representation Persistence uses for this schema.
      const encoded = entry.schema
        ? yield* Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(entry.schema))(base))
        : Option.none()
      yield* Effect.uninterruptible(Effect.gen(function*() {
        yield* setVersion(name, token)
        // Built from the entry as it is now, not as it was before the I/O above: what
        // is written outside the key's lock meanwhile (a load's `loadedFrom`, a read's
        // schema) stays. Tags and patches change only under the lock, so they still
        // are the ones the stamps and the encoding were made for.
        yield* Ref.update(state, (s) => touching(
          withEntry(s, name, (live) => holding(update(live), base, freshUntil, usableUntil, token, stamps)),
          [name],
        ))
        if (Option.isSome(encoded)) {
          yield* store.set(new StoreKey(name, Schema.Unknown), Exit.succeed({
            value: encoded.value, freshUntil: finite(freshUntil), usableUntil: finite(usableUntil),
            version: token, epochs: stamps, tags: [...entry.tags],
          })).pipe(unkept("A key's value could not be written to the storage"))
        }
        yield* tell(name)
      }))
    })

    /** One load of a key, in the cache's own `FiberMap`: it outlives its readers. What
     * it brings is written only if its key and its tags were left alone meanwhile. */
    const commitLoad = Effect.fnUntraced(function*(name: string, options: ReadOptions, data: unknown, from: number, retries: number): Effect.fn.Return<Loaded | null> {
      const at = now()
      const said = Option.getOrUndefined(Option.flatMap(Option.fromNullishOr(options.freshness), (ask) => ask()))
      const tags = options.tags?.(data) ?? []
      const current = yield* Ref.get(state)
      const loadedEntry = (entry: Entry): Entry => ({ ...entry, tags: new Set(tags), schema: options.schema ?? entry.schema })
      const writtenSince = touchedSince(current, [name], from)
      if (said && !said.keep) {
        // no-store, whatever happened meanwhile: this answer is for the read that asked
        // and nobody after it, so it is neither held nor stored, and never kept. A value
        // written since is the app's, and stays.
        const held = entryOf(current, name).held
        if (writtenSince && held && held.usableUntil > at) return { data: held.data, keep: true }
        const token = yield* nextVersion(name)
        const shown = compose(entryOf(current, name).patches, data)
        yield* Effect.uninterruptible(Effect.gen(function*() {
          yield* setVersion(name, token)
          yield* unstore(name)
          yield* Ref.update(state, (s) => touching(withEntry(s, name, (entry) => ({ ...entry, held: undefined })), [name]))
          yield* tell(name)
        }))
        return { data: shown, keep: false }
      }
      if (touchedSince(current, [name, ...tags], from)) {
        const held = entryOf(current, name).held
        // Written since: that write is the latest word, and this answer is dropped.
        if (held && writtenSince && held.usableUntil > at) return { data: held.data, keep: true }
        // Made old while in flight (an `expire`): the server changed after this load
        // asked, so its answer may not have the change. Whoever waits gets a load
        // that starts now; only a key made old again and again settles for the answer
        // it has, and then never as fresh.
        if (retries < MAX_RELOADS) return null
        yield* write(name, data, 0, 0, loadedEntry)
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
      yield* write(name, data, freshUntil, said ? freshUntil + said.staleFor : Number.POSITIVE_INFINITY, loadedEntry)
      return { data: (yield* entryNow(name)).held!.data, keep: true }
    })

    const load = Effect.fn("Store.load")(function*(name: string, options: ReadOptions, from: number): Effect.fn.Return<Loaded, unknown> {
      for (let retries = 0; ; retries++) {
        const data = yield* options.load
        if (options.schema) yield* Schema.decodeUnknownEffect(Schema.toType(options.schema))(data).pipe(
          Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
        )
        const result = yield* serially(name)(commitLoad(name, options, data, from, retries))
        if (result !== null) return result
        from = yield* markLoad(name)
      }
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
      used(name)
      yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
      if (options.schema && !peekEntry(name).schema) yield* Ref.update(state, (s) => withEntry(s, name, (entry) => ({ ...entry, schema: options.schema })))
      const { held } = yield* entryNow(name)
      // A key is shared by routes, and held as one of them read it: what memory holds is
      // this read's only if it is of this read's type. Another type is loaded again.
      const fits = !held || !options.schema || (yield* Effect.isSuccess(Schema.decodeUnknownEffect(Schema.toType(options.schema))(held.data)))
      if (held !== peekEntry(name).held) return yield* read(name, options)
      const at = now()
      if (!fits && !options.force) return yield* read(name, { ...options, force: true })
      // Fresh, and usable, until those times, not at them: an answer that is stale at once
      // (no-cache) is asked for again on every read, the same millisecond included.
      if (!options.force && held && at < held.usableUntil) {
        return { data: held.data, source: at >= held.freshUntil ? "stale-cache" as const : "cache" as const, keep: true }
      }
      if (!options.force && !held && !(yield* FiberMap.has(loads, name)) && options.schema) {
        const asked = (yield* Ref.get(state)).clock
        const stored = yield* fromStore(name, options.schema, options.tags)
        if (touchedSince(yield* Ref.get(state), [name], asked)) return yield* read(name, options)
        if (Option.isSome(stored) && now() < stored.value.usableUntil) {
          // Drawn at once, and stale: the caller loads it again behind it. Only if memory
          // still holds nothing and nothing touched the key while the store answered: a
          // value written meanwhile (a `set`) is newer than anything on disk.
          const saved = stored.value
          const tags = new Set(saved.tags ?? options.tags?.(saved.value))
          const installed = yield* serially(name)(Ref.modify(state, (s) => {
            if (entryOf(s, name).held || touchedSince(s, [name, ...tags], asked) || now() >= saved.usableUntil) {
              return [Option.none<unknown>(), s] as const
            }
            const next = withEntry(s, name, (entry) => holding(
              { ...entry, tags, schema: options.schema }, saved.value, 0, saved.usableUntil, saved.version ?? "", saved.epochs ?? {},
            ))
            return [Option.some(entryOf(next, name).held!.data), next] as const
          }))
          if (Option.isNone(installed)) return yield* read(name, options)
          return { data: installed.value, source: "stored" as const, keep: true }
        }
      }
      // A forced read joins a load that started after the key was last written; any
      // other read joins whatever load is in flight.
      const running = yield* FiberMap.get(loads, name)
      const current = yield* Ref.get(state)
      const writtenAt = Option.getOrElse(HashMap.get(current.touched, name), () => 0)
      const joining = Option.isSome(running) && (!options.force || entryOf(current, name).loadedFrom >= writtenAt)
      const fiber = joining
        ? running.value
        : yield* Effect.flatMap(markLoad(name), (from) => FiberMap.run(loads, name, load(name, options, from)))
      const result = yield* awaitLoad(name, fiber)
      if (options.schema) {
        const valid = yield* Effect.result(Schema.decodeUnknownEffect(Schema.toType(options.schema))(result.data))
        if (Result.isFailure(valid)) {
          // While a patch is live, reloading cannot replace its projected value.
          if (peekEntry(name).patches.length) {
            return yield* Effect.die(new InvalidCacheWrite({ key: name, issue: valid.failure.message }))
          }
          return yield* read(name, { ...options, force: true })
        }
      }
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
    const setValue = Effect.fn("Store.set")(function*(name: string, data: unknown) {
      yield* checked(name, data)
      const at = now()
      const held = (yield* entryNow(name)).held
      const freshFor = held ? Math.max(0, held.freshUntil - at) : 0
      yield* write(name, data, at + freshFor, held?.usableUntil ?? Number.POSITIVE_INFINITY)
    })

    const settlePatch = (name: string, id: number, confirm: boolean) => serially(name)(Effect.gen(function*() {
      const entry = yield* entryNow(name)
      if (!entry.held || !entry.patches.some((patch) => patch.id === id)) return
      const patches = confirm
        ? entry.patches.map((patch) => patch.id === id ? { ...patch, confirmed: true } : patch)
        : entry.patches.filter((patch) => patch.id !== id)
      let base = entry.held.base
      let head = 0
      while (head < patches.length && patches[head]!.confirmed) {
        base = patches[head]!.change(base)
        head++
      }
      const rest = patches.slice(head)
      if (confirm || head > 0) {
        yield* write(name, base, entry.held.freshUntil, entry.held.usableUntil, (current) => ({ ...current, patches: rest }))
      } else {
        yield* Effect.uninterruptible(Effect.andThen(
          Ref.update(state, (s) => withEntry(s, name, (current) => repatched(current, rest))), tell(name),
        ))
      }
    }).pipe(Effect.withSpan(confirm ? "Store.keep" : "Store.unpatch")))

    /** Made old because what they were built from changed: they forget it, until
     * they load again, and are expired as any key is (and what was built from them). */
    const outdated = (names: ReadonlyArray<string>): Effect.Effect<void> =>
      Effect.andThen(
        Ref.update(builtFrom, (all) => HashMap.removeMany(all, names)),
        Effect.suspend(() => Effect.asVoid(shape.expire(names))),
      )

    const shape = {
      read: (key, options) => Effect.acquireUseRelease(
        Effect.sync(() => readers.set(key, (readers.get(key) ?? 0) + 1)),
        () => read(key, options),
        () => Effect.sync(() => {
          const count = readers.get(key)! - 1
          if (count === 0) readers.delete(key)
          else readers.set(key, count)
        }),
      ),
      peek: (name) => {
        const held = peekEntry(name).held
        if (held) used(name)
        const at = now()
        return held && at < held.usableUntil ? { data: held.data, stale: at >= held.freshUntil } : null
      },
      knows: (name) => peekEntry(name).known,
      holds: Effect.fn("Store.holds")(function*(name: string, schema?: Codec) {
        const held = (yield* entryNow(name)).held
        if (held) {
          if (schema && !(yield* Effect.isSuccess(Schema.decodeUnknownEffect(Schema.toType(schema))(held.data)))) return false
          return now() < held.usableUntil
        }
        if (!schema) return false
        const stored = yield* fromStore(name, schema)
        return Option.isSome(stored) && now() < stored.value.usableUntil
      }),
      snapshot: (name, data) => {
        const entry = peekEntry(name)
        const held = entry.held
        if (!held || entry.patches.length || !Object.is(data, held.base) || now() >= held.usableUntil) return null
        return { version: held.version, usableUntil: Number.isFinite(held.usableUntil) ? held.usableUntil : null, epochs: held.epochs }
      },
      seed: (name, data, snapshot, stamp = {}, tags = []) => serially(name)(Effect.gen(function*() {
        used(name)
        const until = stamp.usableUntil ?? Number.POSITIVE_INFINITY
        if (now() >= until || (yield* entryNow(name)).held) return false
        const current = yield* version(name)
        if (current !== "" && current !== snapshot) return false
        if (!(yield* currentEpochs(name, tags, stamp.epochs ?? {})) || now() >= until) return false
        yield* Ref.update(state, (s) => withEntry(s, name, (entry) => holding({ ...entry, tags: new Set(tags) }, data, 0, until, snapshot, stamp.epochs ?? {})))
        return true
      }).pipe(Effect.withSpan("Store.seed"))),
      adopt: (name, data, options) =>
        serially(name)(Effect.gen(function*() {
          if (options.ifVersion !== undefined && (yield* version(name)) !== options.ifVersion) return
          const at = now()
          const { freshFor, usableFor } = options.lifetime
          yield* write(name, data, at + freshFor, usableFor === null ? Number.POSITIVE_INFINITY : at + usableFor, (entry) => ({
            ...entry, schema: options.schema ?? entry.schema, tags: new Set(options.tags ?? entry.tags),
          }))
        }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } }))),
      lifetime: Effect.fn("Store.lifetime")(function*(name: string) {
        const held = (yield* entryNow(name)).held
        const at = now()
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
      invalidate: (name) => serially(name)(
        Ref.update(state, (s) =>
          touching(
            withEntry(s, name, (entry) => ({ ...entry, held: entry.held && { ...entry.held, freshUntil: 0 } })),
            [name],
          ))),
      version,
      patch: (name, id, change) => serially(name)(Effect.gen(function*() {
        if (!(yield* entryNow(name)).held) return false
        yield* Effect.uninterruptible(Effect.andThen(
          Ref.update(state, (s) => withEntry(s, name, (entry) => repatched(entry, [...entry.patches, { id, change }]))), tell(name),
        ))
        return true
      }).pipe(Effect.withSpan("Store.patch"))),
      unpatch: (name, id) => settlePatch(name, id, false),
      keep: (name, id) => settlePatch(name, id, true),
      expire: (names) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
        const wanted = new Set(names)
        const matching = (s: State) => [...s.entries]
          .filter(([key, entry]) => [...dependencies(key, entry.tags)].some((dep) => wanted.has(dep)))
          .map(([key]) => key)
        const keys = new Set([...wanted, ...matching(yield* Ref.get(state))])
        const markers = yield* Effect.forEach(wanted, (name) => Effect.map(epoch(name), (v) => [name, nextToken(v)] as const))
        const versions = yield* Effect.forEach(keys, (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
        return yield* Effect.uninterruptible(Effect.gen(function*() {
          for (const [name, revision] of markers) {
            yield* expiryVersions.set(name, revision).pipe(unkept("A key's expiry could not be written to the storage"))
          }
          for (const [name, revision] of versions) {
            yield* setVersion(name, revision)
            yield* unstore(name)
          }
          // A load can start during the storage I/O. Mark it too before releasing
          // the commit lock; its answer must observe this expiry.
          const hit = yield* Ref.modify(state, (s) => {
            const hits = matching(s)
            let next = touching(s, [...wanted, ...hits])
            for (const name of hits) next = withEntry(next, name, (entry) => ({
              ...entry, held: entry.patches.length && entry.held ? { ...entry.held, freshUntil: 0, usableUntil: 0 } : undefined,
            }))
            return [hits, next] as const
          })
          if (generationScope.state._tag !== "Closed") {
            // What was asked for too, held or not: what was built from it must hear.
            for (const name of new Set([...hit, ...wanted])) yield* PubSub.publish(expired, name)
          }
          return hit
        }))
      }).pipe(Effect.withSpan("Store.expire"))),
      dependencies: (name) => Effect.map(Ref.get(builtFrom), (all) =>
        Option.match(HashMap.get(all, name), { onNone: () => [], onSome: (reads) => [...reads.keys()] })),
      dependOn: (name, reads) => Effect.gen(function*() {
        yield* Ref.update(builtFrom, (all) => reads.size ? HashMap.set(all, name, reads) : HashMap.remove(all, name))
        // One of them changed after it was read, before this was said: old already.
        for (const [dep, read] of reads) {
          if ((yield* version(dep)) !== read) return yield* outdated([name])
        }
      }),
      touch: (names) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
        const revisions = yield* Effect.forEach(new Set(names), (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
        yield* Effect.uninterruptible(Effect.forEach(revisions, ([name, revision]) => setVersion(name, revision), { discard: true }))
      })),
    } satisfies Omit<StoreShape, "rotate" | "changes" | "expirations" | "retainWhile">

    // A key changed or made old reaches what was built from it, if it was built from
    // another version than the one there is now (its own load's write is not news).
    const follow = (name: string) => Effect.gen(function*() {
      const dependents = [...HashMap.filter(yield* Ref.get(builtFrom), (reads) => reads.has(name))]
      if (dependents.length === 0) return
      const now = yield* version(name)
      const stale = dependents.filter(([, reads]) => reads.get(name) !== now).map(([key]) => key)
      if (stale.length) yield* outdated(stale)
    })
    const heard = yield* PubSub.subscribe(changed)
    const madeOld = yield* PubSub.subscribe(expired)
    yield* Effect.forkIn(
      Effect.forever(Effect.flatMap(Effect.raceFirst(PubSub.take(heard), PubSub.take(madeOld)), follow)),
      generationScope,
    )
    return shape
  })

  const acquire = (id: string) => Effect.gen(function*() {
    const child = yield* Scope.fork(scope)
    const service = yield* open(id).pipe(Effect.provideService(Scope.Scope, child), Effect.onExit((exit) =>
      Exit.isFailure(exit) ? Scope.close(child, exit) : Effect.void))
    return { service, child }
  })
  const rotations = yield* Semaphore.make(1)
  let current = yield* acquire("")
  // Delegate when an Effect runs, so one prepared before a rotation still reads the
  // current namespace. An operation already in progress retains its original store.
  return {
    read: (...args) => Effect.suspend(() => current.service.read(...args)),
    peek: (name) => current.service.peek(name),
    knows: (key) => current.service.knows(key),
    holds: (...args) => Effect.suspend(() => current.service.holds(...args)),
    snapshot: (...args) => current.service.snapshot(...args),
    seed: (...args) => Effect.suspend(() => current.service.seed(...args)),
    adopt: (...args) => Effect.suspend(() => current.service.adopt(...args)),
    lifetime: (key) => Effect.suspend(() => current.service.lifetime(key)),
    isCurrent: (...args) => Effect.suspend(() => current.service.isCurrent(...args)),
    set: (key, data) => Effect.suspend(() => current.service.set(key, data)),
    update: (key, change) => Effect.suspend(() => current.service.update(key, change)),
    invalidate: (key) => Effect.suspend(() => current.service.invalidate(key)),
    version: (key) => Effect.suspend(() => current.service.version(key)),
    patch: (...args) => Effect.suspend(() => current.service.patch(...args)),
    keep: (...args) => Effect.suspend(() => current.service.keep(...args)),
    unpatch: (...args) => Effect.suspend(() => current.service.unpatch(...args)),
    expire: (keys) => Effect.suspend(() => current.service.expire(keys)),
    touch: (keys) => Effect.suspend(() => current.service.touch(keys)),
    dependOn: (key, reads) => Effect.suspend(() => current.service.dependOn(key, reads)),
    dependencies: (key) => Effect.suspend(() => current.service.dependencies(key)),
    rotate: (identity) => rotations.withPermits(1)(Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
      const next = yield* restore(acquire(identity))
      const old = current
      current = next
      yield* Scope.close(old.child, Exit.void)
    })).pipe(Effect.withSpan("Store.rotate"))),
    retainWhile: (holds) => Effect.asVoid(Effect.acquireRelease(
      Effect.sync(() => { consumers.add(holds) }),
      () => Effect.sync(() => { consumers.delete(holds) }),
    )),
    changes: PubSub.subscribe(changed),
    expirations: PubSub.subscribe(expired),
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
