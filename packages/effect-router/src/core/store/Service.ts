import { Context, Effect, Option, Schema } from "effect"
import type { Fiber } from "effect"
import { cacheFailureOwner, cacheOwner } from "../CacheKey"
import type { Freshness } from "../Freshness"
import type { CacheShape } from "../Cache"
import type { Loads } from "../Loads"

/** A key's version: a count and a random part, one per write, so two tabs that read
 * the same count still write different versions. "" when none was written. */
export const VersionToken = Schema.String.check(Schema.isPattern(/^(?:\d+\.[0-9a-z-]+)?$/))
export type VersionToken = typeof VersionToken.Type

/** Where a read found its value. `network`: loaded for this read. `cache`: fresh in
 * memory. `stale-cache`: in memory past its time. `stored`: from the store, after a
 * reload or in another tab. The last two are loaded again behind what they show. */
export const CacheSource = Schema.Literals(["network", "cache", "stale-cache", "stored"])
export type CacheSource = typeof CacheSource.Type

/** How much longer a value is fresh, and may be drawn at all (`null`: as long as
 * nothing replaces it), in milliseconds from when it is told: relative, so two
 * machines' clocks never have to agree. */
export const Lifetime = Schema.Struct({
  freshFor: Schema.Number,
  usableFor: Schema.NullOr(Schema.Number),
})
export type Lifetime = typeof Lifetime.Type

/** No time left: what is told of a value nobody may reuse. */
export const spent: Lifetime = { freshFor: 0, usableFor: 0 }

/** The time a lifetime told at `at` has left at `now`, by one clock. */
export const remainingAt = (lifetime: Lifetime, at: number, now: number): Lifetime => {
  const passed = Math.max(0, now - at)
  return {
    freshFor: Math.max(0, lifetime.freshFor - passed),
    usableFor: Option.getOrNull(Option.map(Option.fromNullOr(lifetime.usableFor), (left) => Math.max(0, left - passed))),
  }
}

export const CacheRead = Schema.Struct({
  data: Schema.Unknown,
  source: CacheSource,
  /** Opaque revision of this read. Older Store implementations may omit it. */
  version: Schema.optional(Schema.String),
  /** Whether the cache keeps it for later reads: false for a one-shot response, and
   * for every answer of a cache that keeps nothing. */
  keep: Schema.Boolean,
  /** Whether its response lets anybody keep it at all: false for `no-store`. What a
   * history entry, or an HTTP cache downstream, may keep, whatever the cache does. */
  storable: Schema.Boolean,
  /** How much longer this answer may be reused, from `at`: what its response said,
   * or its reader's own time. Spent for a one-shot response. */
  lifetime: Lifetime,
  /** When `lifetime` was told, by this machine's clock: what passed since is taken off
   * it wherever the answer is composed, written or sent (`remainingAt`). */
  at: Schema.Number,
  /** The keys this answer was built from, as its load said. */
  builtFrom: Schema.Array(Schema.String),
  /** The exact inputs observed by a one-shot read, including any known indirect
   * inputs. When omitted its direct dependencies are the observations. The SSR
   * boundary chooses which keys may be disclosed and which travel as query names. */
  inputs: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type CacheRead = typeof CacheRead.Type
export const inputsOfRead = (answer: CacheRead): ReadonlyArray<string> =>
  answer.inputs ?? answer.builtFrom

export type Codec = Schema.Codec<unknown, unknown>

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

/** The keys made old together. The router reloads the visible keys in either
 * kind of batch. An explicit expiry also forces HTTP revalidation. */
export interface ExpiryBatch {
  readonly cause: "explicit" | "dependency"
  readonly keys: ReadonlyArray<string>
}

/** What the store does: its cache's port, read through the loads in flight. */
export interface StoreOperations extends Omit<CacheShape, "current" | "rotate"> {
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
  /** Moves the store to another session: every load under way is interrupted (its
   * answer, however late, is never written), and its cache moves too (`Cache.rotate`).
   * To the session it already follows, it does nothing. */
  readonly rotate: (identity: string) => Effect.Effect<void>
  /** The cache and the loads in flight it is made of (`Store.over`): what a program
   * that reads through it provides beside it (`Store.provide`). */
  readonly ports: { readonly cache: CacheShape; readonly loads: Loads["Service"] }
}

/**
 * The store, as an Effect service: a `Cache` read through the loads in flight
 * (`Loads`), one per key, shared by every reader of it. The tag declares what it
 * does, and `StoreShape` is derived from it. Its Layers say where it keeps what it
 * holds.
 */
export class Store extends Context.Service<Store, StoreOperations>()("effect-router/Store") {}

/** What the store does: the service's own shape, derived from its tag. */
export type StoreShape = Store["Service"]

