import { Context, Effect, Option, Schema } from "effect"
import type { Fiber, PubSub, Scope } from "effect"
import { bindCacheKey, cacheFailureOwner, cacheOwner } from "../CacheKey"
import type { CacheKey } from "../CacheKey"
import type { Freshness } from "../Freshness"
import type { PatchId } from "./State"
import { VersionToken } from "./Persistence"

/** Where a read found its value. `network`: loaded for this read. `cache`: fresh in
 * memory. `stale-cache`: in memory past its time. `stored`: from the store, after a
 * reload or in another tab. The last two are loaded again behind what they show. */
export const CacheSource = Schema.Literals(["network", "cache", "stale-cache", "stored"])
export type CacheSource = typeof CacheSource.Type

/** Local provenance of one exact, one-shot answer. Wire serializers select
 * which of these keys or query names they may disclose. */
export const readInputs: unique symbol = Symbol("effect-router/Store/readInputs")

export const CacheRead = Schema.Struct({
  data: Schema.Unknown,
  source: CacheSource,
  /** Opaque revision of this read. Older Store implementations may omit it. */
  version: Schema.optional(Schema.String),
  /** False for a one-shot response or a pending optimistic projection. */
  keep: Schema.Boolean,
})
export type CacheRead = typeof CacheRead.Type
const isKeyList = Schema.is(Schema.Array(Schema.String))
export const inputsOfRead = (answer: CacheRead): ReadonlyArray<string> =>
  readInputs in answer && isKeyList(answer[readInputs]) ? answer[readInputs] : []

export type Codec = Schema.Codec<unknown, unknown>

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

/** How a read goes, as data: how long what it holds is fresh, and whether to load
 * anyway. */
export const ReadTiming = Schema.Struct({
  staleMillis: Schema.Number,
  force: Schema.Boolean,
})
export type ReadTiming = typeof ReadTiming.Type

/** A shared load failed and the reader has no schema proving that failure is its own. */
export class IncompatibleLoadFailure extends Schema.TaggedError<IncompatibleLoadFailure>()("IncompatibleLoadFailure", { key: Schema.String }) {}

/** A read: its timing, and what it runs (the load, and what is asked of it once it
 * ends), which are Effects and functions, not data. */
export interface ReadOptions extends ReadTiming {
  readonly [cacheOwner]?: object | undefined
  /** Plain route loaders have no error schema. Their own failure has their route's type. */
  readonly [cacheFailureOwner]?: object | undefined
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

/** The router refreshes the full screen for an explicit expiry, and only the
 * derived entries for a change to an input. Public key subscribers receive both. */
export interface ExpiryBatch {
  readonly cause: "explicit" | "dependency"
  readonly keys: ReadonlyArray<string>
}
export const expiryBatches: unique symbol = Symbol("effect-router/Store/expiryBatches")

/** A committed value, its reuse window and dependency keys from one observation. */
export interface InspectedEntry {
  readonly data: unknown
  readonly version: string
  readonly lifetime: Lifetime
  readonly builtFrom: ReadonlyArray<string>
}

/**
 * The store, as an Effect service: the tag declares what it does (operations that are
 * Effects, so a schema describes none of them), and `StoreShape` is derived from it.
 * Its Layers say where it keeps what it holds.
 */
export class Store extends Context.Service<Store, {
  readonly inspect?: (key: string) => Option.Option<InspectedEntry>
  /** Claims the value contract before a router uses a snapshot or resource. */
  readonly [bindCacheKey]: (name: string, owner: object, schema?: Codec) => Effect.Effect<void>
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
  readonly adopt: (key: string, data: unknown, options: { readonly lifetime: Lifetime; readonly receivedAt?: number | undefined; readonly schema?: Codec | undefined; readonly tags?: ReadonlyArray<string>; readonly ifVersion?: string; readonly builtFrom?: ReadonlyArray<string> | undefined }) => Effect.Effect<boolean>
  /** A `no-store` answer the network gave elsewhere (a server's render): what memory
   * and the storage held of the key goes, its version moves, and nothing of the answer
   * is kept, as a `no-store` read of this store would leave it. Only while the key is
   * still at `ifVersion` and this session's store is the one open: false otherwise,
   * and nothing changes (a write made since is newer). */
  readonly revoke: (key: string, ifVersion: string, observed?: { readonly keys?: ReadonlyArray<string>; readonly queries?: ReadonlyArray<string> }) => Effect.Effect<boolean>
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
  readonly patch: PatchOperation
  readonly unpatch: (key: string, id: PatchId) => Effect.Effect<void>
  /** The change was made: it becomes part of the key's value, until a load replaces it. */
  readonly keep: (key: string, id: PatchId) => Effect.Effect<void>
  /** Makes old every key named, or tagged with a name given, including a load of
   * one still in flight: each is loaded again before it is drawn next. */
  readonly expire: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  /** What a key's value was built from: the keys its load read, each at the version
   * it read. A successful replacement publishes its own dependencies. When one of them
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
  readonly [expiryBatches]?: Effect.Effect<PubSub.Subscription<ExpiryBatch>, never, Scope.Scope>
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

/** The reusable value and its metadata, captured before an encoder can suspend.
 * An older Store implementation proves the same value survived its metadata reads. */
export const inspect = Effect.fnUntraced(function*(
  store: StoreShape, key: string, expected?: Pick<CacheRead, "data" | "version">,
): Effect.fn.Return<Option.Option<InspectedEntry>> {
  const matches = (data: unknown, version: string) => !expected || (version === expected.version && Object.is(data, expected.data))
  if (store.inspect) return Option.filter(store.inspect(key), (entry) => matches(entry.data, entry.version))
  const held = store.peek(key)
  if (Option.isNone(held)) return Option.none()
  const data = held.value.data
  const before = store.snapshot(key, data)
  if (Option.isNone(before) || !matches(data, before.value.version)) return Option.none()
  const lifetime = yield* store.lifetime(key)
  const builtFrom = yield* store.dependencies(key)
  const after = store.snapshot(key, data)
  if (Option.isNone(lifetime) || Option.isNone(after) || before.value.version !== after.value.version) return Option.none()
  return Option.some({ data, version: after.value.version, lifetime: lifetime.value, builtFrom })
})

export interface PatchOperation {
  <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>): Effect.Effect<Option.Option<PatchId>>
  (name: string, change: (data: unknown) => unknown): Effect.Effect<Option.Option<PatchId>>
  <A>(...request: PatchRequest<A>): Effect.Effect<Option.Option<PatchId>>
}

export type PatchRequest<A> = [key: CacheKey<A>, change: (data: A) => NoInfer<A>] | [name: string, change: (data: unknown) => unknown]
