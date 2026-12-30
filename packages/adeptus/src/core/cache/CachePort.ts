/** The `Cache` service: what a router asks of where it keeps answers, and what a load
 * brings back to it. The framework implements it, twice: `CacheNone`, which keeps
 * nothing, and `@adeptus/core/cache`'s, which keeps what it may in memory and in a
 * `CacheStorage`, the port an adapter implements. The store reads it; the facade
 * `Cache` adds the default layer. */
import { Context } from "effect"
import type { Effect, Option, PubSub, Scope } from "effect"
import type { CacheStorageError } from "./CacheStorage"
import type { CacheKey } from "./CacheKey"
import type { Freshness } from "./Freshness"
import type { Lookup, VersionedRead } from "./CacheLookup"
import type { Codec, ExpiryBatch, Lifetime, ReadOptions, SnapshotStamp } from "./CacheContract"

/** What one load brought, as its cache took it: its answer, at the version it was
 * written at, with the time it has left and what it was built from.
 *
 * @since 0.2.0
 * @category Cache
 */
export type Landed = Omit<VersionedRead, "source">

/** What a load brought back to its cache: the answer, when its load began (the clock
 * `begin` gave), how many times it began again, what it read and what its response
 * said of its timing.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface Landing {
  readonly data: unknown
  readonly from: number
  readonly retries: number
  readonly reads: ReadonlyMap<string, string>
  /** Exact local provenance captured by a composed query, including indirect
   * inputs. A one-shot adapter can return it as the landed answer's `inputs`. */
  readonly inputs?: ReadonlyArray<string> | undefined
  /** Keys and tags observed through a recovered failure, without a value revision.
   * @since 0.3.0
   */
  readonly recovered?: ReadonlyArray<string> | undefined
  readonly said: Option.Option<Freshness>
}

/** One session's entries, as a read goes through them: pinned when the read starts,
 * so a read never writes into the session that comes after it.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheSession {
  /** Synchronous local admission check after a reader suspended preparing its view.
   * @since 0.3.0
   */
  readonly isCurrent?: (key: string, version: string) => boolean
  /** Whether a later answer took the place of this one. Not so for a key made old or
   * forgotten since, which has none.
   * @since 0.8.8
   */
  readonly replaced?: (key: string, version: string) => boolean
  /** The same, asking the storage too: another tab may have changed the key, or what it
   * was built from, and this session has not heard of it.
   * @since 0.8.8
   */
  readonly confirm?: (key: string, version: string) => Effect.Effect<boolean>
  /** What the cache answers without loading, after claiming the reader's contract.
   * `loading`: whether a load of the key is in flight. */
  readonly lookup: (key: string, options: ReadOptions, loading: boolean) => Effect.Effect<Lookup, unknown>
  /** Marks the load about to begin. Its producer can still be running after its
   * last reader leaves. The returned tick is carried through to commit. */
  readonly begin: (key: string) => Effect.Effect<number, never, Scope.Scope>
  /** Whether the load in flight began after the key was last written: a forced read joins it. */
  readonly joinable: (key: string) => boolean
  /** Takes what a load brought, under the key's lock: the answer to give, or None to
   * load again (the key was made old meanwhile). */
  readonly commit: (key: string, options: ReadOptions, landing: Landing) => Effect.Effect<Option.Option<Landed>>
  /** One reader more, or one less, of a key: what it holds stays while it is read. */
  readonly reading: (key: string, by: 1 | -1) => Effect.Effect<void>
}

/**
 * Read-only snapshot of a single cache entry for devtools and diagnostics.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheEntrySnapshot {
  readonly key: string
  readonly stale: boolean
  readonly freshLeftMillis: number
  readonly usableLeftMillis: number | null
  readonly builtFrom: ReadonlyArray<string>
  readonly dependents: ReadonlyArray<string>
  readonly families: ReadonlyArray<string>
  readonly retained: boolean
  readonly version: string
}

/** What a read asks of the cache: the session it pins, what it holds now, and the
 * contract a value is read back with.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheReads {
  readonly current: () => CacheSession
  readonly claim: (name: string, owner: object, schema?: Codec) => Effect.Effect<void>
  readonly peek: (
    key: string,
  ) => Option.Option<{ readonly data: unknown; readonly stale: boolean; readonly lifetime: Lifetime }>
  readonly knows: (key: string) => boolean
  readonly holds: (key: string, schema?: Codec) => Effect.Effect<boolean>
  readonly version: (key: string) => Effect.Effect<string>
  /** Optional read-only snapshot of all entries and their dependency graph (devtools). */
  readonly inspect?: Effect.Effect<ReadonlyArray<CacheEntrySnapshot>>
  /** Optional simulation of which keys would expire in cascade if `names` were invalidated. */
  readonly dependentsOf?: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
}

/**
 * What changes what it holds: the app's own writes, expiry, and a move to another session.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheWrites {
  /** Checked forms of the same mutations. Set and update report acceptance.
   * Expiry returns Some(matches) even when the accepted batch matched no local
   * entries. None indicates rejection. Atomic backend failures use the error
   * channel. Text stores acknowledge local changes only.
   * @since 0.4.0
   */
  readonly mutations: {
    readonly set: <A>(key: CacheKey<A>, data: NoInfer<A>) => Effect.Effect<boolean, CacheStorageError>
    readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => Effect.Effect<boolean, CacheStorageError>
    readonly expire: (
      names: ReadonlyArray<string>,
    ) => Effect.Effect<Option.Option<ReadonlyArray<string>>, CacheStorageError>
  }
  readonly set: <A>(key: CacheKey<A>, data: NoInfer<A>) => Effect.Effect<void>
  readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => Effect.Effect<void>
  readonly invalidate: (key: string) => Effect.Effect<void>
  /** Return the directly matched keys. Subscribers receive the names and
   * every affected key, including transitive dependents, in one batch. */
  readonly expire: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>>
  readonly rotate: (identity: string) => Effect.Effect<boolean>
}

/** The data and expiry policy of one shipped value.
 * @since 0.4.0
 * @category Cache
 */
export interface Shipment {
  readonly lifetime: Lifetime
  readonly receivedAt?: number | undefined
  readonly schema?: Codec | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly builtFrom?: ReadonlyArray<string> | undefined
}

/** Inputs known before a codec or a network operation can suspend.
 * @since 0.4.0
 * @category Cache
 */
export interface Observations {
  readonly tags?: ReadonlyArray<string> | undefined
  readonly keys?: ReadonlyArray<string> | undefined
  /** Watch every member of each family. An ordinary family tag only observes explicit family expiry. */
  readonly queries?: ReadonlyArray<string> | undefined
}

/** One attempt on one key. Only its first terminal operation may publish.
 * The final check includes all reserved keys, tags and query families even
 * when omitted at adoption or revocation. Delivery without retention also
 * checks the input revisions. Closing the scope or rotating the session
 * withdraws permission. A target that depends on itself or its own query
 * family cannot publish. An ordinary invalidation tag is not a dependency.
 * @since 0.4.0
 * @category Cache
 */
export interface Reservation {
  readonly version: string
  readonly check: Effect.Effect<boolean, CacheStorageError>
  readonly adopt: (
    data: unknown,
    options: Shipment,
  ) => Effect.Effect<"Stored" | "Delivered" | "Rejected", CacheStorageError>
  readonly revoke: (observed?: Observations) => Effect.Effect<boolean, CacheStorageError>
}

/** Reserve before asynchronous work. Immediate adoption opens its own scope
 * and reports whether the cache kept the value.
 * @since 0.2.0
 * @category Cache
 */
export interface CacheHydration {
  readonly snapshot: (key: string, data: unknown) => Option.Option<SnapshotStamp>
  readonly reserve: (key: string, known?: Observations) => Effect.Effect<Reservation, CacheStorageError, Scope.Scope>
  readonly adopt: (key: string, data: unknown, options: Shipment) => Effect.Effect<boolean>
}

/**
 * What follows it: the keys made old or changed, and what a screen keeps visible.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheEvents {
  readonly expirations: Effect.Effect<PubSub.Subscription<ExpiryBatch>, never, Scope.Scope>
  readonly changes: Effect.Effect<PubSub.Subscription<string>, never, Scope.Scope>
  readonly retainWhile: (holds: (key: string) => boolean) => Effect.Effect<void, never, Scope.Scope>
}

/** What the `Cache` service does: its four faces, one service, which the framework
 * implements over a `CacheStorage`. Code that needs one face is typed by that face
 * alone.
 *
 * @since 0.2.0
 * @category Cache
 */
export interface CacheOperations extends CacheReads, CacheWrites, CacheHydration, CacheEvents {}

/**
 * The router's cache: the service the store reads through. The framework builds it
 * (`Cache.none`, `Cache.memory`, `Cache.over(storage)` of `@adeptus/core/cache`); an
 * adapter implements the storage under it, `CacheStorage`.
 *
 * @since 0.2.0
 * @category Cache
 */
export class Cache extends /*#__PURE__*/ Context.Service<Cache, CacheOperations>()("adeptus/Cache") {}

/**
 * The `Cache` service's shape.
 *
 * @since 0.2.0
 * @category Cache
 */
export type CacheShape = Cache["Service"]
