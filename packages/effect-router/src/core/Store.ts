import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Clock,
  Context,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  HashMap,
  Layer,
  Match,
  MutableRef,
  Option,
  PrimaryKey,
  PubSub,
  Random,
  Record,
  Ref,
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
 * - Behind memory, `Persistence` over the `KeyValueStore` the Layer chooses (memory
 *   here; a storage of the platform, as `web/WebStore` gives) keeps what a read names a schema for, with the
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
  /** Told of the fiber this read's `load` runs in, as the read starts it, before
   * anything else can happen: not when the read joins a load another started. What a
   * read that lends that load its services (a query's `define`) waits for. */
  readonly onLoad?: ((fiber: Fiber.Fiber<unknown, unknown>) => void) | undefined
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
  /** Ends every load in flight, and waits for each to end, its finalizers included:
   * again, until none is left, also one a load's finalizer started as it ended. The
   * store stays as it was otherwise: what it holds, and later reads, which load again.
   * What a server's request does before it releases the services those loads used,
   * while those services and the store are still there for their own finalizers. */
  readonly interruptLoads: Effect.Effect<void>
  /** What memory holds and may be drawn, without loading or asking the store, and
   * whether it is past its time. None for a key it does not hold, or holds too old to draw. */
  readonly peek: (key: string) => Option.Option<{ readonly data: unknown; readonly stale: boolean }>
  /** Whether memory remembers a previous value: its next load is a revalidation. */
  readonly knows: (key: string) => boolean
  /** Whether a read would find something to draw without loading: in memory, or in the store. */
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  /** Captures the version and deadline belonging to this exact committed value. None
   * if the key holds another value, or one under a pending change. */
  readonly snapshot: (key: string, data: unknown) => Option.Option<SnapshotStamp>
  /** Restores a usable snapshot only when its version and expiry tags are still current. */
  readonly seed: (key: string, data: unknown, version: string, stamp?: Partial<SnapshotStamp>, tags?: ReadonlyArray<string>) => Effect.Effect<boolean>
  /** Puts a value as an answer of the network (a server's render shipped it): fresh
   * and usable for its `lifetime`, over whatever memory held, and kept in the storage
   * when a schema is given. The lifetime counts from `receivedAt`, by this store's
   * clock (when the page received it): what has passed since is taken off it. From
   * now without one, or for one ahead of now. With `ifVersion`, only while the key is
   * still at it: true when it was put, false when a write made since is kept. */
  readonly adopt: (key: string, data: unknown, options: { readonly lifetime: Lifetime; readonly receivedAt?: number | undefined; readonly schema?: Codec | undefined; readonly tags?: ReadonlyArray<string>; readonly ifVersion?: string }) => Effect.Effect<boolean>
  /** A `no-store` answer the network gave elsewhere (a server's render): what memory
   * and the storage held of the key goes, its version moves, and nothing of the answer
   * is kept, as a `no-store` read of this store would leave it. Only while the key is
   * still at `ifVersion` and this session's store is the one open: false otherwise,
   * and nothing changes (a write made since is newer). */
  readonly revoke: (key: string, ifVersion: string) => Effect.Effect<boolean>
  /** How much longer the value held under the key is fresh, and may be drawn at all,
   * from now: what a server's render ships with an entry, so the client keeps the
   * response's own timing (`max-age`, `must-revalidate`), not a definition's. None
   * for a key that holds nothing to draw. */
  readonly lifetime: (key: string) => Effect.Effect<Option.Option<Lifetime>>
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
   * key's value until it is kept or taken back, by the id this store gives it: its
   * own among every change made over this store, whoever made it and in whatever
   * session. Others made meanwhile stay. Only over a value memory holds: a relative change over nothing
   * could count twice; None then. */
  readonly patch: (key: string, change: (data: unknown) => unknown) => Effect.Effect<Option.Option<PatchId>>
  readonly unpatch: (key: string, id: PatchId) => Effect.Effect<void>
  /** The change was made: it becomes part of the key's value, until a load replaces it. */
  readonly keep: (key: string, id: PatchId) => Effect.Effect<void>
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
   * patches dropped, and its storage and versions become the session's own. To the
   * session it already follows, it does nothing. */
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

/** An optimistic change over a store's key: each its own, among every change made
 * over that store, whichever router or action made it. */
export const PatchId = Schema.Number.pipe(Schema.brand("PatchId"))
export type PatchId = typeof PatchId.Type

interface Patch {
  readonly id: PatchId
  readonly change: (data: unknown) => unknown
  /** Kept by its action: part of what was written once every patch before it is kept too. */
  readonly confirmed: boolean
}

interface Entry {
  readonly known: boolean
  readonly held: Option.Option<Held>
  readonly patches: ReadonlyArray<Patch>
  readonly tags: ReadonlySet<string>
  readonly schema: Option.Option<Codec>
  /** The clock when the load in flight started. */
  readonly loadedFrom: number
}

interface State {
  readonly clock: number
  readonly entries: HashMap.HashMap<string, Entry>
  /** When each key or tag was last written, expired or invalidated. */
  readonly touched: HashMap.HashMap<string, number>
}

const emptyEntry: Entry = { known: false, held: Option.none(), patches: [], tags: new Set(), schema: Option.none(), loadedFrom: 0 }

const entryOf = (state: State, name: string): Entry => Option.getOrElse(HashMap.get(state.entries, name), () => emptyEntry)

const withEntry = (state: State, name: string, change: (entry: Entry) => Entry): State => ({
  ...state,
  entries: HashMap.set(state.entries, name, change(entryOf(state, name))),
})

/** Each name touched now, one tick of the clock after the one before it. */
const touching = (state: State, names: Iterable<string>): State =>
  Arr.reduce(Arr.fromIterable(names), state, (s, name) => ({
    ...s,
    clock: s.clock + 1,
    touched: HashMap.set(s.touched, name, s.clock + 1),
  }))

const touchedAt = (state: State, name: string) => Option.getOrElse(HashMap.get(state.touched, name), () => 0)

const touchedSince = (state: State, names: Iterable<string>, since: number) =>
  Arr.fromIterable(names).some((name) => touchedAt(state, name) > since)

const compose = (patches: ReadonlyArray<Patch>, base: unknown) => patches.reduce((data, { change }) => change(data), base)

/** A value as it is held: what was written, and what is shown, with the pending
 * changes over it. */
const heldOf = (
  patches: ReadonlyArray<Patch>, base: unknown, freshUntil: number, usableUntil: number, version: string, epochs: SnapshotStamp["epochs"],
): Held => ({ base, data: compose(patches, base), freshUntil, usableUntil, version, epochs })

const holding = (entry: Entry, held: Held): Entry => ({ ...entry, known: true, held: Option.some(held) })

/** The patches changed: what is shown is worked out again from what was written. */
const repatched = (entry: Entry, patches: ReadonlyArray<Patch>): Entry => ({
  ...entry,
  patches,
  held: Option.map(entry.held, (held) => ({ ...held, data: compose(patches, held.base) })),
})

/** No longer fresh: drawn, and loaded again behind what it shows. */
const staled = (entry: Entry): Entry => ({ ...entry, held: Option.map(entry.held, (held) => ({ ...held, freshUntil: 0 })) })

/** Made old: nothing is held, but under a pending change, whose value stays to be
 * shown and is never used as it is. */
const expiredEntry = (entry: Entry): Entry => ({
  ...entry,
  held: Option.map(
    Option.filter(entry.held, () => entry.patches.length > 0),
    (held) => ({ ...held, freshUntil: 0, usableUntil: 0 }),
  ),
})

/** How a pending change is settled: kept (confirmed, until every one before it is
 * too), or taken back. */
const settling: { readonly [How in "keep" | "unpatch"]: (patches: ReadonlyArray<Patch>, id: number) => ReadonlyArray<Patch> } = {
  keep: (patches, id) => patches.map((patch) => ({ ...patch, confirmed: patch.confirmed || patch.id === id })),
  unpatch: (patches, id) => patches.filter((patch) => patch.id !== id),
}

const settleSpan = { keep: "Store.keep", unpatch: "Store.unpatch" } as const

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

/** A time as the storage keeps it: for ever is the greatest number JSON has. */
const finite = (n: number) => Bool.match(Number.isFinite(n), { onTrue: () => n, onFalse: () => Number.MAX_SAFE_INTEGER })

/** A time that ends, or None for ever. */
const ending = (n: number) => Option.liftPredicate(n, Number.isFinite)

const Loaded = CacheRead.mapFields(({ data, keep }) => ({ data, keep }))
type Loaded = typeof Loaded.Type

/** A key, its tags, and each prefix of the key up to a `#`: every name whose expiry
 * makes the key old. */
const dependencies = (name: string, tags: Iterable<string>) => {
  const parts = name.split("#")
  const prefixes = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("#"))
  return new Set([name, ...tags, ...prefixes])
}

/** No version written yet, or the one the snapshot was taken at. */
const isLatest = (current: string, snapshot: string) => current === "" || current === snapshot

/** Whether a value is of a schema's type, where there is one to ask. */
const fits = (schema: Option.Option<Codec>, data: unknown): Effect.Effect<boolean> =>
  Option.match(schema, {
    onNone: () => Effect.succeed(true),
    onSome: (schema) => Effect.isSuccess(Schema.decodeUnknownEffect(Schema.toType(schema))(data)),
  })

/** A value must fit the schema its key is read with, if it has one: a defect if not. */
const fitting = (name: string, schema: Option.Option<Codec>, data: unknown): Effect.Effect<void> =>
  Option.match(schema, {
    onNone: () => Effect.void,
    onSome: (schema) => Schema.decodeUnknownEffect(Schema.toType(schema))(data).pipe(
      Effect.catch((error) => Effect.die(new InvalidCacheWrite({ key: name, issue: error.message }))),
      Effect.asVoid,
    ),
  })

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
  // The optimistic changes made over this store, numbered as they are made: for the
  // life of the store its users hold, through every session it moves to, so an id
  // told before a move never names a change made after it.
  const patches = MutableRef.make(0)
  const open = Effect.fnUntraced(function*(identity: string) {
    const generationScope = yield* Scope.Scope
    const prefix = Bool.match(identity === "", { onTrue: () => "effect-router", onFalse: () => `effect-router.${identity}` })
    const versions = KeyValueStore.prefix(kvs, `${prefix}:version:`)
    const expiryVersions = KeyValueStore.prefix(kvs, `${prefix}:expiry:`)
    const store = yield* persistence.make({ storeId: prefix, timeToLive: () => STORED_FOR_MILLIS })
    const loads = yield* FiberMap.make<string, Loaded, unknown>()
    // Every load still running, also one another load of its key replaced, which the
    // map no longer names but may still be running its finalizers.
    const running = new Set<Fiber.Fiber<Loaded, unknown>>()
    // While loads are being ended (`interruptLoads`), one that starts then, a load's
    // finalizer reading another key, say, is ended too, at once: else the finalizer
    // that waits for it would wait for ever, and the load ending with it.
    const endingLoads = MutableRef.make(0)
    /** Starts the load of a key, telling the read that started it and keeping it
     * among those running, all at once: nothing can come between. */
    const started = (name: string, options: ReadOptions) =>
      Effect.uninterruptible(Effect.flatMap(markLoad(name), (from) =>
        Effect.tap(FiberMap.run(loads, name, load(name, options, from)), (fiber) =>
          Effect.sync(() => {
            running.add(fiber)
            fiber.addObserver(() => running.delete(fiber))
            options.onLoad?.(fiber)
          }).pipe(Effect.andThen(Effect.when(
            Effect.forkDetach(Fiber.interrupt(fiber)),
            Effect.sync(() => MutableRef.get(endingLoads) > 0),
          ))))))
    const state = yield* Ref.make<State>({ clock: 0, entries: HashMap.empty(), touched: HashMap.empty() })

    // The clock is the one the store was built with (a `TestClock` in tests): read
    // synchronously, since `peek` draws without running an Effect.
    const now = () => clock.currentTimeMillisUnsafe()
    const idleMillis = 5 * 60 * 1_000
    const access = new Map<string, number>()
    const readers = new Map<string, number>()
    const used = (name: string) => access.set(name, now())
    /** One reader more, or one less, of a key: counted while its read lasts. */
    const reading = (key: string, by: 1 | -1) => Effect.sync(() => {
      const count = (readers.get(key) ?? 0) + by
      Bool.match(count > 0, { onTrue: () => readers.set(key, count), onFalse: () => readers.delete(key) })
    })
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
      // An entry stays while something of it is going on, it was used lately, or a
      // consumer still shows it.
      const stays = (entry: Entry, key: string) =>
        entry.patches.length > 0 || readers.has(key) || busy.has(key) || FiberMap.hasUnsafe(loads, key) ||
        at - (access.get(key) ?? 0) < idleMillis || [...consumers].some((holds) => holds(key))
      const kept = yield* Ref.updateAndGet(state, (s) => ({
        ...s,
        entries: HashMap.filter(s.entries, stays),
        touched: Bool.match(canForgetTouches, {
          onTrue: () => HashMap.filter(s.touched, (at) => at > watermark),
          onFalse: () => s.touched,
        }),
      }))
      for (const key of [...access.keys()].filter((key) => !HashMap.has(kept.entries, key) && !busy.has(key))) access.delete(key)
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
    /** Told only while this session's store is open: one that was rotated away says nothing. */
    const whileOpen = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.asVoid(Effect.when(effect, Effect.sync(() => generationScope.state._tag !== "Closed")))
    const tell = (name: string) => whileOpen(PubSub.publish(changed, name))

    // Versions: a token per write. Another tab's write gives another token, so a
    // snapshot is current only if no write, here or there, came after it. The store
    // never fails a read: what it cannot give is what it does not hold.
    const version = (name: string) =>
      versions.get(name).pipe(
        // Written by this tab or another, or by anything else with the same key: decoded.
        Effect.flatMap((raw) => Schema.decodeUnknownEffect(VersionToken)(raw ?? "")),
        Effect.orElseSucceed((): VersionToken => ""),
      )
    /** Whether the key's version is the one expected, where one is. */
    const versionIs = (name: string, expected: Option.Option<string>) =>
      Option.match(expected, {
        onNone: () => Effect.succeed(true),
        onSome: (expected) => Effect.map(version(name), (current) => current === expected),
      })
    const nextToken = (previous: string) => `${(Number.parseInt(previous, 10) || 0) + 1}.${random.nextIntUnsafe().toString(36)}`
    const nextVersion = (name: string) => Effect.map(version(name), nextToken)
    // The storage may refuse a write (its quota, a private window): memory still holds
    // the value, so the cache goes on, and the log says what was not kept.
    const unkept = (message: string) => Effect.ignore({ log: "Warn", message })
    const setVersion = (name: string, token: string) =>
      versions.set(name, token).pipe(unkept("A key's version could not be written to the storage"))

    const epoch = (name: string) =>
      expiryVersions.get(name).pipe(Effect.map((value) => value ?? ""), Effect.orElseSucceed(() => ""))
    const epochsOf = (names: Iterable<string>) =>
      Effect.map(Effect.forEach(names, (name) => Effect.map(epoch(name), (v) => [name, v] as const)), Object.fromEntries)
    /** Whether none of what makes the key old was expired since the stamps were taken. */
    const currentEpochs = (name: string, tags: Iterable<string>, stamps: SnapshotStamp["epochs"]) =>
      Effect.map(
        Effect.findFirst(dependencies(name, tags), (key) =>
          Effect.map(epoch(key), (current) => current !== Option.getOrElse(Record.get(stamps, key), () => ""))),
        Option.isNone,
      )

    const fromStore = Effect.fnUntraced(function*(name: string, schema: Codec, tagsOf?: ReadOptions["tags"]) {
      const found = yield* Effect.option(store.get(new StoreKey(name, schema)))
      const saved: Option.Option<Timed> = found.pipe(Option.flatMap(Option.fromNullishOr), Option.flatMap(Exit.getSuccess))
      return yield* Option.match(saved, {
        onNone: () => Effect.succeedNone,
        onSome: (saved) => Effect.gen(function*() {
          const current = (yield* currentEpochs(name, saved.tags ?? tagsOf?.(saved.value) ?? [], saved.epochs ?? {})) &&
            (yield* versionIs(name, Option.fromUndefinedOr(saved.version)))
          return Option.liftPredicate(saved, () => current)
        }),
      })
    })

    const unstore = (name: string) =>
      store.remove(new StoreKey(name, Schema.Unknown)).pipe(unkept("A key could not be removed from the storage"))

    /** A `no-store` answer's mark on its key: neither held nor stored, at a new version,
     * so no snapshot or copy taken before it is current any more. */
    const revoked = (name: string) => Effect.gen(function*() {
      const token = yield* nextVersion(name)
      yield* Effect.uninterruptible(Effect.gen(function*() {
        yield* setVersion(name, token)
        yield* unstore(name)
        yield* Ref.update(state, (s) => touching(withEntry(s, name, (entry) => ({ ...entry, held: Option.none() })), [name]))
        yield* tell(name)
      }))
    })

    /** Writes a key's value: its version, memory and the storage, as one step. Gives
     * what is shown of it, with the pending changes over it. */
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
      const encoded = yield* Option.match(entry.schema, {
        onNone: () => Effect.succeedNone,
        onSome: (schema) => Effect.option(Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(base)),
      })
      return yield* Effect.uninterruptible(Effect.gen(function*() {
        yield* setVersion(name, token)
        // Built from the entry as it is now, not as it was before the I/O above: what
        // is written outside the key's lock meanwhile (a load's `loadedFrom`, a read's
        // schema) stays. Tags and patches change only under the lock, so they still
        // are the ones the stamps and the encoding were made for.
        const shown = yield* Ref.modify(state, (s) => {
          const live = update(entryOf(s, name))
          const held = heldOf(live.patches, base, freshUntil, usableUntil, token, stamps)
          return [held.data, touching({ ...s, entries: HashMap.set(s.entries, name, holding(live, held)) }, [name])] as const
        })
        for (const value of Option.toArray(encoded)) {
          yield* store.set(new StoreKey(name, Schema.Unknown), Exit.succeed({
            value, freshUntil: finite(freshUntil), usableUntil: finite(usableUntil),
            version: token, epochs: stamps, tags: [...entry.tags],
          })).pipe(unkept("A key's value could not be written to the storage"))
        }
        yield* tell(name)
        return shown
      }))
    })

    /**
     * What becomes of a load's answer, under its key's lock: the first of these that
     * applies. None says to load again.
     *
     * 1. Written since the load started, and what was written is still usable: that
     *    write is the latest word, and this answer is dropped.
     * 2. `no-store`: the answer is for the read that asked and nobody after it.
     * 3. Made old while in flight (an `expire`): loaded again, a few times.
     * 4. A change of the app's is pending over the key: the answer is not written.
     * 5. Otherwise it is written, with the times its response allowed.
     */
    const commitLoad = Effect.fnUntraced(function*(
      name: string, options: ReadOptions, data: unknown, from: number, retries: number,
    ): Effect.fn.Return<Option.Option<Loaded>> {
      const at = now()
      const said = Option.flatMap(Option.fromNullishOr(options.freshness), (ask) => ask())
      const tags = options.tags?.(data) ?? []
      const current = yield* Ref.get(state)
      const entry = entryOf(current, name)
      const loadedEntry = (entry: Entry): Entry => ({
        ...entry,
        tags: new Set(tags),
        schema: Option.orElse(Option.fromNullishOr(options.schema), () => entry.schema),
      })
      const kept = (data: unknown): Option.Option<Loaded> => Option.some({ data, keep: true })
      const writtenSince = touchedSince(current, [name], from)
      const latest = Option.filter(entry.held, (held) => writtenSince && held.usableUntil > at)

      // no-store, whatever happened meanwhile: neither held nor stored, and never kept.
      // A value written since is the app's, and stays (the first case).
      const forThisReadOnly = () =>
        Effect.as(revoked(name), Option.some<Loaded>({ data: compose(entry.patches, data), keep: false }))
      // Made old while in flight: the server changed after this load asked, so its
      // answer may not have the change. Whoever waits gets a load that starts now;
      // only a key made old again and again settles for the answer it has, and then
      // never as fresh.
      const madeOld = () => Bool.match(retries < MAX_RELOADS, {
        onTrue: () => Effect.succeedNone,
        onFalse: () => Effect.map(write(name, data, 0, 0, loadedEntry), kept),
      })
      // A change of the app's is pending over the key: the server may have made it
      // already, and this answer would then carry it under the patch that shows it,
      // counting it twice. The value shown stays, made stale, and the action's own
      // refresh loads it once the change is kept.
      const underPatch = (held: Held) => Effect.as(Ref.update(state, (s) => withEntry(s, name, staled)), kept(held.data))
      const written = () => {
        // Fresh for as long as the response said, or the read's own time where it said nothing.
        const freshUntil = at + Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => options.staleMillis)
        const usableUntil = Option.match(said, {
          onNone: () => Number.POSITIVE_INFINITY,
          onSome: (said) => freshUntil + said.staleFor,
        })
        return Effect.map(write(name, data, freshUntil, usableUntil, loadedEntry), kept)
      }

      return yield* Option.match(latest, {
        onSome: (held) => Effect.succeed(kept(held.data)),
        onNone: () =>
          Match.value({
            noStore: Option.exists(said, (said) => !said.keep),
            old: touchedSince(current, [name, ...tags], from),
          }).pipe(
            Match.when({ noStore: true }, forThisReadOnly),
            Match.when({ old: true }, madeOld),
            Match.orElse(() =>
              Option.match(Option.filter(entry.held, () => entry.patches.length > 0), { onSome: underPatch, onNone: written })
            ),
          ),
      })
    })

    /** One load of a key, in the cache's own `FiberMap`: it outlives its readers. What
     * it brings is written only if its key and its tags were left alone meanwhile. */
    const loadFrom = (name: string, options: ReadOptions, from: number, retries: number): Effect.Effect<Loaded, unknown> =>
      Effect.gen(function*() {
        const data = yield* options.load
        yield* fitting(name, Option.fromNullishOr(options.schema), data)
        const taken = yield* serially(name)(commitLoad(name, options, data, from, retries))
        return yield* Option.match(taken, {
          onSome: (loaded) => Effect.succeed(loaded),
          onNone: () => Effect.flatMap(markLoad(name), (from) => loadFrom(name, options, from, retries + 1)),
        })
      })
    const load = Effect.fn("Store.load")((name: string, options: ReadOptions, from: number) => loadFrom(name, options, from, 0))

    /** Waits for the load of a key. One replaced by a forced read is followed to the
     * load that replaced it. */
    const awaitLoad = (name: string, fiber: Fiber.Fiber<Loaded, unknown>): Effect.Effect<Loaded, unknown> =>
      Effect.flatMap(Fiber.await(fiber), (exit) =>
        Bool.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
          onFalse: () => exit,
          onTrue: () => Effect.flatMap(FiberMap.get(loads, name), (next) =>
            Option.match(Option.filter(next, (other) => other !== fiber), {
              onNone: () => exit,
              onSome: (other) => awaitLoad(name, other),
            })),
        }))

    /** A read, from the network: the load of its key, joined or started. */
    const fromNetwork = (name: string, options: ReadOptions, schema: Option.Option<Codec>): Effect.Effect<CacheRead, unknown> =>
      Effect.gen(function*() {
        // A forced read joins a load that started after the key was last written; any
        // other read joins whatever load is in flight.
        const running = yield* FiberMap.get(loads, name)
        const current = yield* Ref.get(state)
        const joined = Option.filter(running, () => !options.force || entryOf(current, name).loadedFrom >= touchedAt(current, name))
        const fiber = yield* Option.match(joined, {
          onSome: (fiber) => Effect.succeed(fiber),
          onNone: () => started(name, options),
        })
        const result = yield* awaitLoad(name, fiber)
        // The load is shared: its answer may be of another read's type.
        const misfit = yield* Option.match(schema, {
          onNone: () => Effect.succeedNone,
          onSome: (schema) => Effect.option(Effect.flip(Schema.decodeUnknownEffect(Schema.toType(schema))(result.data))),
        })
        return yield* Option.match(misfit, {
          onNone: () => Effect.succeed<CacheRead>({ data: result.data, source: "network", keep: result.keep }),
          onSome: (issue) => Bool.match(peekEntry(name).patches.length > 0, {
            // While a patch is live, reloading cannot replace its projected value.
            onTrue: () => Effect.die(new InvalidCacheWrite({ key: name, issue: issue.message })),
            onFalse: () => read(name, { ...options, force: true }),
          }),
        })
      })

    /** What the storage kept, put in memory: only if memory still holds nothing and
     * nothing touched the key while the storage answered. A value written meanwhile
     * (a `set`) is newer than anything on disk. Gives what is shown of it. */
    const install = (name: string, options: ReadOptions, schema: Codec, saved: Timed, asked: number) => {
      const tags = new Set(saved.tags ?? options.tags?.(saved.value) ?? [])
      return serially(name)(Ref.modify(state, (s) => {
        const entry = entryOf(s, name)
        const free = Option.isNone(entry.held) && !touchedSince(s, [name, ...tags], asked) && now() < saved.usableUntil
        const held = heldOf(entry.patches, saved.value, 0, saved.usableUntil, saved.version ?? "", saved.epochs ?? {})
        return Bool.match(free, {
          onFalse: () => [Option.none<unknown>(), s] as const,
          onTrue: () =>
            [Option.some(held.data), withEntry(s, name, (entry) => holding({ ...entry, tags, schema: Option.some(schema) }, held))] as const,
        })
      }))
    }

    /** A read, from the storage: what a reload, or another tab, left there. Drawn at
     * once, and stale: the caller loads it again behind it. */
    const fromStorage = (name: string, options: ReadOptions, schema: Codec): Effect.Effect<CacheRead, unknown> =>
      Effect.gen(function*() {
        const asked = (yield* Ref.get(state)).clock
        const stored = yield* fromStore(name, schema, options.tags)
        const touched = touchedSince(yield* Ref.get(state), [name], asked)
        const usable = Option.filter(stored, (saved) => now() < saved.usableUntil)
        return yield* Bool.match(touched, {
          // Touched while the storage answered: read again, from memory.
          onTrue: () => read(name, options),
          onFalse: () => Option.match(usable, {
            onNone: () => fromNetwork(name, options, Option.some(schema)),
            onSome: (saved) => Effect.flatMap(install(name, options, schema, saved, asked), Option.match({
              onNone: () => read(name, options),
              onSome: (data) => Effect.succeed<CacheRead>({ data, source: "stored", keep: true }),
            })),
          }),
        })
      })

    /** A read that memory does not answer: the storage is asked only for a key that is
     * read with a schema, holds nothing and is not loading; anything else loads. */
    const beyondMemory = (name: string, options: ReadOptions, schema: Option.Option<Codec>, held: Option.Option<Held>): Effect.Effect<CacheRead, unknown> =>
      Effect.gen(function*() {
        const asks = !options.force && Option.isNone(held) && !(yield* FiberMap.has(loads, name))
        return yield* Option.match(Option.filter(schema, () => asks), {
          onNone: () => fromNetwork(name, options, schema),
          onSome: (schema) => fromStorage(name, options, schema),
        })
      })

    const read: StoreShape["read"] = Effect.fn("Store.read")(function*(name: string, options: ReadOptions): Effect.fn.Return<CacheRead, unknown> {
      used(name)
      yield* Effect.annotateCurrentSpan({ key: name, force: options.force })
      const schema = Option.fromNullishOr(options.schema)
      // The first schema a key is read with is the one its writes are checked against.
      for (const first of Option.toArray(Option.filter(schema, () => Option.isNone(peekEntry(name).schema)))) {
        yield* Ref.update(state, (s) => withEntry(s, name, (entry) => ({ ...entry, schema: Option.some(first) })))
      }
      const { held } = yield* entryNow(name)
      // A key is shared by routes, and held as one of them read it: what memory holds is
      // this read's only if it is of this read's type. Another type is loaded again.
      const mine = yield* Option.match(held, { onNone: () => Effect.succeed(true), onSome: (held) => fits(schema, held.data) })
      const changed = Option.getOrUndefined(held) !== Option.getOrUndefined(peekEntry(name).held)
      const at = now()
      // Fresh, and usable, until those times, not at them: an answer that is stale at once
      // (no-cache) is asked for again on every read, the same millisecond included.
      const usable = Option.filter(held, (held) => !options.force && at < held.usableUntil)
      return yield* Match.value({ changed, another: !mine && !options.force }).pipe(
        // Changed while it was checked: read again.
        Match.when({ changed: true }, () => read(name, options)),
        Match.when({ another: true }, () => read(name, { ...options, force: true })),
        Match.orElse(() => Option.match(usable, {
          onSome: (held) => Effect.succeed<CacheRead>({
            data: held.data,
            source: Bool.match(at >= held.freshUntil, { onTrue: () => "stale-cache", onFalse: () => "cache" }),
            keep: true,
          }),
          onNone: () => beyondMemory(name, options, schema, held),
        })),
      )
    })

    /** A write the app makes must fit the schema its key is read with, if it has one:
     * what is drawn and what is persisted are then always what the route declared. */
    const checked = (name: string, data: unknown) =>
      Effect.flatMap(entryNow(name), ({ schema }) => fitting(name, schema, data))

    // One write of a key at a time: an update reads, works out and writes its value
    // (the version, memory, the storage) as one step, so two at once both count. A
    // key's lock lives while some write holds it or waits for it, and goes after.
    const setValue = Effect.fn("Store.set")(function*(name: string, data: unknown) {
      yield* checked(name, data)
      const at = now()
      const held = (yield* entryNow(name)).held
      // As fresh, and as usable, as what it replaces was; over nothing, stale at once.
      const freshUntil = Option.match(held, { onNone: () => at, onSome: (held) => Math.max(at, held.freshUntil) })
      const usableUntil = Option.match(held, { onNone: () => Number.POSITIVE_INFINITY, onSome: (held) => held.usableUntil })
      yield* write(name, data, freshUntil, usableUntil)
    })

    const settlePatch = (name: string, id: PatchId, how: "keep" | "unpatch") => serially(name)(Effect.gen(function*() {
      const entry = yield* entryNow(name)
      const patched = Option.filter(entry.held, () => entry.patches.some((patch) => patch.id === id))
      for (const held of Option.toArray(patched)) {
        // Those kept, up to the first still pending, become part of what was written.
        const [kept, pending] = Arr.span(settling[how](entry.patches, id), (patch) => patch.confirmed)
        yield* Bool.match(how === "keep" || kept.length > 0, {
          onTrue: () => Effect.asVoid(
            write(name, compose(kept, held.base), held.freshUntil, held.usableUntil, (current) => ({ ...current, patches: pending })),
          ),
          onFalse: () => Effect.uninterruptible(Effect.andThen(
            Ref.update(state, (s) => withEntry(s, name, (current) => repatched(current, pending))), tell(name),
          )),
        })
      }
    }).pipe(Effect.withSpan(settleSpan[how])))

    /** Made old because what they were built from changed: they forget it, until
     * they load again, and are expired as any key is (and what was built from them). */
    const outdated = (names: ReadonlyArray<string>): Effect.Effect<void> =>
      Effect.andThen(
        Ref.update(builtFrom, (all) => HashMap.removeMany(all, names)),
        Effect.suspend(() => Effect.asVoid(shape.expire(names))),
      )

    const endAll: Effect.Effect<void> = Effect.suspend(() =>
      Bool.match(running.size === 0, {
        onTrue: () => Effect.void,
        onFalse: () => Effect.andThen(Fiber.interruptAll([...running]), endAll),
      }))
    const interruptLoads = Effect.acquireUseRelease(
      Effect.sync(() => MutableRef.update(endingLoads, (n) => n + 1)),
      () => endAll,
      () => Effect.sync(() => MutableRef.update(endingLoads, (n) => n - 1)),
    )

    const shape = {
      read: (key, options) => Effect.acquireUseRelease(reading(key, 1), () => read(key, options), () => reading(key, -1)),
      interruptLoads,
      peek: (name) => {
        const held = peekEntry(name).held
        for (const _ of Option.toArray(held)) used(name)
        const at = now()
        return Option.map(
          Option.filter(held, (held) => at < held.usableUntil),
          (held) => ({ data: held.data, stale: at >= held.freshUntil }),
        )
      },
      knows: (name) => peekEntry(name).known,
      holds: Effect.fn("Store.holds")(function*(name: string, schema?: Codec) {
        const asked = Option.fromNullishOr(schema)
        const held = (yield* entryNow(name)).held
        return yield* Option.match(held, {
          onSome: (held) => Effect.map(fits(asked, held.data), (mine) => mine && now() < held.usableUntil),
          onNone: () => Option.match(asked, {
            onNone: () => Effect.succeed(false),
            onSome: (schema) => Effect.map(fromStore(name, schema), (stored) => Option.exists(stored, (saved) => now() < saved.usableUntil)),
          }),
        })
      }),
      snapshot: (name, data) => {
        const entry = peekEntry(name)
        return Option.map(
          Option.filter(entry.held, (held) => entry.patches.length === 0 && Object.is(data, held.base) && now() < held.usableUntil),
          (held) => ({ version: held.version, usableUntil: Option.getOrNull(ending(held.usableUntil)), epochs: held.epochs }),
        )
      },
      seed: (name, data, snapshot, stamp = {}, tags = []) => serially(name)(Effect.gen(function*() {
        used(name)
        const until = stamp.usableUntil ?? Number.POSITIVE_INFINITY
        const epochs = stamp.epochs ?? {}
        // Each asked only if the one before it holds: still usable and nothing held,
        // no write after the snapshot, and nothing it answers to expired since.
        const free = now() < until && Option.isNone((yield* entryNow(name)).held)
        const latest = free && isLatest(yield* version(name), snapshot)
        const current = latest && (yield* currentEpochs(name, tags, epochs)) && now() < until
        yield* Effect.when(
          Ref.update(state, (s) => withEntry(s, name, (entry) =>
            holding({ ...entry, tags: new Set(tags) }, heldOf(entry.patches, data, 0, until, snapshot, epochs)))),
          Effect.succeed(current),
        )
        return current
      }).pipe(Effect.withSpan("Store.seed"))),
      adopt: (name, data, options) =>
        serially(name)(Effect.gen(function*() {
          // Only over the version asked for, where one is: another was written since.
          const wanted = yield* versionIs(name, Option.fromUndefinedOr(options.ifVersion))
          const at = Math.min(now(), options.receivedAt ?? Number.POSITIVE_INFINITY)
          const { freshFor, usableFor } = options.lifetime
          const usableUntil = Option.match(Option.fromNullOr(usableFor), {
            onNone: () => Number.POSITIVE_INFINITY,
            onSome: (usableFor) => at + usableFor,
          })
          yield* Effect.when(
            write(name, data, at + freshFor, usableUntil, (entry) => ({
              ...entry,
              schema: Option.orElse(Option.fromNullishOr(options.schema), () => entry.schema),
              tags: new Set(options.tags ?? entry.tags),
            })),
            Effect.succeed(wanted),
          )
          return wanted
        }).pipe(Effect.withSpan("Store.adopt", { attributes: { key: name } }))),
      revoke: (name, ifVersion) =>
        serially(name)(Effect.gen(function*() {
          const open = generationScope.state._tag !== "Closed"
          const wanted = open && (yield* versionIs(name, Option.some(ifVersion)))
          yield* Effect.when(revoked(name), Effect.succeed(wanted))
          return wanted
        }).pipe(Effect.withSpan("Store.revoke", { attributes: { key: name } }))),
      lifetime: Effect.fn("Store.lifetime")(function*(name: string) {
        const held = (yield* entryNow(name)).held
        const at = now()
        return Option.map(
          Option.filter(held, (held) => at < held.usableUntil),
          (held): Lifetime => ({
            freshFor: Math.max(0, held.freshUntil - at),
            usableFor: Option.getOrNull(Option.map(ending(held.usableUntil), (until) => until - at)),
          }),
        )
      }),
      isCurrent: (name, snapshot) => Effect.map(version(name), (current) => isLatest(current, snapshot)),
      set: (name, data) => serially(name)(setValue(name, data)),
      update: <A>(name: CacheKey<A>, change: (data: A) => A) =>
        serially(name)(Effect.gen(function*() {
          for (const held of Option.toArray((yield* entryNow(name)).held)) {
            // The value held under a key is of the key's own type.
            const next = change(unsafeCoerce<A>(held.base))
            yield* checked(name, next)
            yield* write(name, next, held.freshUntil, held.usableUntil)
          }
        }).pipe(Effect.withSpan("Store.update", { attributes: { key: name } }))),
      invalidate: (name) => serially(name)(Ref.update(state, (s) => touching(withEntry(s, name, staled), [name]))),
      version,
      patch: (name, change) => serially(name)(Effect.gen(function*() {
        // Only over a value memory holds.
        const holds = Option.isSome((yield* entryNow(name)).held)
        return yield* Effect.when(
          Effect.uninterruptible(Effect.gen(function*() {
            const id = PatchId.make(MutableRef.incrementAndGet(patches))
            yield* Ref.update(state, (s) => withEntry(s, name, (entry) => repatched(entry, [...entry.patches, { id, change, confirmed: false }])))
            yield* tell(name)
            return id
          })),
          Effect.succeed(holds),
        )
      }).pipe(Effect.withSpan("Store.patch"))),
      unpatch: (name, id) => settlePatch(name, id, "unpatch"),
      keep: (name, id) => settlePatch(name, id, "keep"),
      expire: (names) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
        const wanted = new Set(names)
        const matching = (s: State) => [...s.entries]
          .filter(([key, entry]) => [...dependencies(key, entry.tags)].some((dep) => wanted.has(dep)))
          .map(([key]) => key)
        const keys = new Set([...wanted, ...matching(yield* Ref.get(state))])
        const markers = yield* Effect.forEach(wanted, (name) => Effect.map(epoch(name), (v) => [name, nextToken(v)] as const))
        const revisions = yield* Effect.forEach(keys, (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
        return yield* Effect.uninterruptible(Effect.gen(function*() {
          yield* Effect.forEach(markers, ([name, revision]) =>
            expiryVersions.set(name, revision).pipe(unkept("A key's expiry could not be written to the storage")), { discard: true })
          yield* Effect.forEach(revisions, ([name, revision]) => Effect.andThen(setVersion(name, revision), unstore(name)), { discard: true })
          // A load can start during the storage I/O. Mark it too before releasing
          // the commit lock; its answer must observe this expiry.
          const hit = yield* Ref.modify(state, (s) => {
            const hits = matching(s)
            return [hits, Arr.reduce(hits, touching(s, [...wanted, ...hits]), (next, name) => withEntry(next, name, expiredEntry))] as const
          })
          // What was asked for too, held or not: what was built from it must hear. In one
          // batch: who follows them hears what one expiry made old together.
          yield* whileOpen(PubSub.publishAll(expired, new Set([...hit, ...wanted])))
          return hit
        }))
      }).pipe(Effect.withSpan("Store.expire"))),
      dependencies: (name) => Effect.map(Ref.get(builtFrom), (all) =>
        Option.match(HashMap.get(all, name), { onNone: () => [], onSome: (reads) => [...reads.keys()] })),
      dependOn: (name, reads) => Effect.gen(function*() {
        yield* Ref.update(builtFrom, (all) => Bool.match(reads.size > 0, {
          onTrue: () => HashMap.set(all, name, reads),
          onFalse: () => HashMap.remove(all, name),
        }))
        // One of them changed after it was read, before this was said: old already.
        const changed = yield* Effect.findFirst(reads, ([dep, read]) => Effect.map(version(dep), (current) => current !== read))
        yield* Effect.when(outdated([name]), Effect.succeed(Option.isSome(changed)))
      }),
      touch: (names) => TxReentrantLock.withWriteLock(commits, Effect.gen(function*() {
        const revisions = yield* Effect.forEach(new Set(names), (name) => Effect.map(nextVersion(name), (v) => [name, v] as const))
        yield* Effect.uninterruptible(Effect.forEach(revisions, ([name, revision]) => setVersion(name, revision), { discard: true }))
      })),
    } satisfies Omit<StoreShape, "rotate" | "changes" | "expirations" | "retainWhile">

    // A key changed or made old reaches what was built from it, if it was built from
    // another version than the one there is now (its own load's write is not news).
    const follow = Effect.fnUntraced(function*(name: string) {
      const dependents = [...HashMap.filter(yield* Ref.get(builtFrom), (reads) => reads.has(name))]
      yield* Arr.match(dependents, {
        onEmpty: () => Effect.void,
        onNonEmpty: (dependents) => Effect.flatMap(version(name), (current) =>
          Arr.match(dependents.filter(([, reads]) => reads.get(name) !== current).map(([key]) => key), {
            onEmpty: () => Effect.void,
            onNonEmpty: outdated,
          })),
      })
    })
    const heard = yield* PubSub.subscribe(changed)
    const madeOld = yield* PubSub.subscribe(expired)
    yield* Effect.forkIn(
      Effect.forever(Effect.flatMap(Effect.raceFirst(PubSub.take(heard), PubSub.take(madeOld)), follow)),
      generationScope,
    )
    return shape
  })

  const acquire = Effect.fnUntraced(function*(id: string) {
    const child = yield* Scope.fork(scope)
    const service = yield* open(id).pipe(
      Effect.provideService(Scope.Scope, child),
      Effect.onError((cause) => Scope.close(child, Exit.failCause(cause))),
    )
    return { identity: id, service, child }
  })
  const rotations = yield* Semaphore.make(1)
  const current = MutableRef.make(yield* acquire(""))
  const service = () => MutableRef.get(current).service
  // Delegate when an Effect runs, so one prepared before a rotation still reads the
  // current namespace. An operation already in progress retains its original store.
  return {
    read: (...args) => Effect.suspend(() => service().read(...args)),
    interruptLoads: Effect.suspend(() => service().interruptLoads),
    peek: (name) => service().peek(name),
    knows: (key) => service().knows(key),
    holds: (...args) => Effect.suspend(() => service().holds(...args)),
    snapshot: (...args) => service().snapshot(...args),
    seed: (...args) => Effect.suspend(() => service().seed(...args)),
    adopt: (...args) => Effect.suspend(() => service().adopt(...args)),
    revoke: (...args) => Effect.suspend(() => service().revoke(...args)),
    lifetime: (key) => Effect.suspend(() => service().lifetime(key)),
    isCurrent: (...args) => Effect.suspend(() => service().isCurrent(...args)),
    set: (key, data) => Effect.suspend(() => service().set(key, data)),
    update: (key, change) => Effect.suspend(() => service().update(key, change)),
    invalidate: (key) => Effect.suspend(() => service().invalidate(key)),
    version: (key) => Effect.suspend(() => service().version(key)),
    patch: (...args) => Effect.suspend(() => service().patch(...args)),
    keep: (...args) => Effect.suspend(() => service().keep(...args)),
    unpatch: (...args) => Effect.suspend(() => service().unpatch(...args)),
    expire: (keys) => Effect.suspend(() => service().expire(keys)),
    touch: (keys) => Effect.suspend(() => service().touch(keys)),
    dependOn: (key, reads) => Effect.suspend(() => service().dependOn(key, reads)),
    dependencies: (key) => Effect.suspend(() => service().dependencies(key)),
    // Moved only to another session: two routers over one store that follow one
    // session both hear its change, and the second finds the store already the
    // session's, with what the first loaded for it.
    rotate: (identity) => rotations.withPermits(1)(Effect.uninterruptibleMask((restore) => Effect.when(
      Effect.gen(function*() {
        const next = yield* restore(acquire(identity))
        const old = MutableRef.getAndSet(current, next)
        yield* Scope.close(old.child, Exit.void)
      }),
      Effect.sync(() => MutableRef.get(current).identity !== identity),
    ))).pipe(Effect.asVoid, Effect.withSpan("Store.rotate")),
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
