import { Context, Layer } from "effect"
import type { Effect, Option, PubSub, Scope } from "effect"
import type { CacheKey } from "./CacheKey"
import type { Freshness } from "./Freshness"
import type { Lookup } from "./CacheLookup"
import * as None from "./CacheNone"
import type { Codec, ExpiryBatch, Lifetime, ReadOptions, SnapshotStamp } from "./store/Service"

/** What one load brought, as its cache took it: its answer, at the version it was
 * written at, with the time it has left and what it was built from. */
export interface Landed {
  /** Observed inputs of this exact read, when known beyond its direct dependencies. */
  readonly inputs?: ReadonlyArray<string>
  readonly data: unknown
  readonly keep: boolean
  readonly storable: boolean
  readonly version: string
  readonly lifetime: Lifetime
  /** When `lifetime` was told, by this machine's clock. */
  readonly at: number
  readonly builtFrom: ReadonlyArray<string>
}

export type { VersionedRead } from "./CacheLookup"

export { Lookup } from "./CacheLookup"
export { contractOf, decodeWith, InvalidCacheWrite, ownerOfRead } from "./CacheKey"
export type { CacheKey } from "./CacheKey"

/** What a load brought back to its cache: the answer, when its load began (the clock
 * `begin` gave), how many times it began again, what it read and what its response
 * said of its timing. */
export interface Landing {
  readonly data: unknown
  readonly from: number
  readonly retries: number
  readonly reads: ReadonlyMap<string, string>
  /** Exact local provenance captured by a composed query, including indirect
   * inputs. A one-shot adapter can return it as the landed answer's `inputs`. */
  readonly inputs?: ReadonlyArray<string> | undefined
  readonly said: Option.Option<Freshness>
}

/** One session's entries, as a read goes through them: pinned when the read starts,
 * so a read never writes into the session that comes after it. */
export interface CacheSession {
  /** What the cache answers without loading, after claiming the reader's contract.
   * `loading`: whether a load of the key is in flight. */
  readonly lookup: (key: string, options: ReadOptions, loading: boolean) => Effect.Effect<Lookup, unknown>
  /** Marks the load about to begin. Its producer can still be running after its
   * last reader leaves. The returned tick is carried through to commit. */
  readonly begin: (key: string, producing?: () => boolean) => Effect.Effect<number>
  /** Whether the load in flight began after the key was last written: a forced read joins it. */
  readonly joinable: (key: string) => boolean
  /** Takes what a load brought, under the key's lock: the answer to give, or None to
   * load again (the key was made old meanwhile). */
  readonly commit: (key: string, options: ReadOptions, landing: Landing) => Effect.Effect<Option.Option<Landed>>
  /** One reader more, or one less, of a key: what it holds stays while it is read. */
  readonly reading: (key: string, by: 1 | -1) => Effect.Effect<void>
}

/**
 * The cache the router reads through, as a port: what it retains of each key, what a
 * load commits to it, what makes its keys old and who hears of it, by session. Its
 * implementations say what it keeps (`Store.layerMemory`: memory and a storage).
 */
export class Cache extends Context.Service<Cache, {
  /** The session it holds data of now: what a read pins as it starts. */
  readonly current: () => CacheSession
  /** Claims the value contract before a router uses a snapshot or resource. */
  readonly claim: (name: string, owner: object, schema?: Codec) => Effect.Effect<void>
  /** What it holds and may be drawn, without loading or asking its storage, whether
   * it is past its time, and the time it has left. None for a key it does not hold, or
   * holds too old to draw. */
  readonly peek: (key: string) => Option.Option<{ readonly data: unknown; readonly stale: boolean; readonly lifetime: Lifetime }>
  /** Whether it remembers a previous value: its next load is a revalidation. */
  readonly knows: (key: string) => boolean
  /** Whether a read would find something to draw without loading: in memory, or in the store. */
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  /** Captures the version and deadline belonging to this exact committed value. None
   * if the key holds another value. */
  readonly snapshot: (key: string, data: unknown) => Option.Option<SnapshotStamp>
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
  readonly revoke: (key: string, ifVersion: string, observed?: { readonly tags?: ReadonlyArray<string>; readonly keys?: ReadonlyArray<string>; readonly queries?: ReadonlyArray<string> }) => Effect.Effect<boolean>
  /** Writes a value, as a change made by the app would. A value that does not fit the
   * schema the key is read with dies with `InvalidCacheWrite`, and nothing is written.
   * A cache that keeps nothing (`none`) writes nothing either: what a screen shows
   * changes with an action's optimistic change, or with the load that follows it. */
  readonly set: <A>(key: CacheKey<A>, data: NoInfer<A>) => Effect.Effect<void>
  readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => Effect.Effect<void>
  /** Marks the key stale: the next read draws it and loads it again behind it. */
  readonly invalidate: (key: string) => Effect.Effect<void>
  /** The key's current version: a token, "" when none was written. */
  readonly version: (key: string) => Effect.Effect<string>
  /** Makes old every key named, or tagged with a name given, including a load of
   * one still in flight: each is loaded again before it is drawn next. */
  readonly expire: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  /** The keys made old from now on (`expire`, a query's `invalidate`), for as long as
   * the scope lasts, by the expiry that made them old together: a screen showing one
   * loads it again. */
  readonly expirations: Effect.Effect<PubSub.Subscription<ExpiryBatch>, never, Scope.Scope>
  /** Keeps entries visible to a consumer while its scope is open. */
  readonly retainWhile: (holds: (key: string) => boolean) => Effect.Effect<void, never, Scope.Scope>
  /** The keys whose value changes from now on, for as long as the scope lasts. */
  readonly changes: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
  /** Moves to another session: memory is emptied, its changes dropped, and its storage
   * and versions become the session's own. True when it moved; to the session it
   * already follows, it does nothing. */
  readonly rotate: (identity: string) => Effect.Effect<boolean>
}>()("effect-router/Cache") {}

export type CacheShape = Cache["Service"]

/** A cache that keeps nothing: every read loads, joined by whoever asks while it
 * runs, and nothing it answers is kept (see `CacheNone`). The default of a router. */
export const none: Layer.Layer<Cache> = Layer.effect(Cache, None.make)
