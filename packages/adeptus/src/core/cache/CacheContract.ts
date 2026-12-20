/**
 * The cache's contract as data: what a read asks (`ReadOptions`), what it answers
 * (`CacheRead`), and the stamps and lifetimes both sides agree on. A leaf: the cache
 * port, its keys, the loads and the store all read it, and it reads none of them.
 */
import { Effect, Option, Schema, SchemaGetter } from "effect"
import type { Fiber } from "effect"
import { DataKey } from "../Ids"
import type { Freshness } from "./Freshness"

/** Who may read a key back: the key's own schema, or what its reader declared. */
export const cacheOwner: unique symbol = Symbol("adeptus/cache/owner")
/** Whose failure a shared load's error is, for readers with no error schema. */
export const cacheFailureOwner: unique symbol = Symbol("adeptus/cache/failureOwner")

/** Query tags are known before a value exists, unlike a loader's data-dependent tags. */
export const queryTags = Symbol("adeptus/cache/queryTags")

/** A key's logical revision. A durable writer adds a random part to its count
 * so tabs cannot collide. A non-retaining session advances on invalidation.
 * The initial revision is "".
 *
 * @since 0.1.0
 * @category Cache
 */
export const VersionToken = /*#__PURE__*/ Schema.String.check(/*#__PURE__*/ Schema.isPattern(/^(?:\d+\.[0-9a-z-]+)?$/))
export type VersionToken = typeof VersionToken.Type
/** A version token read as its parts: how many writes it counts, and the random
 * mark that tells two writes with the same count apart. "" (never written) is none. */
export const CountedVersion = /*#__PURE__*/ VersionToken.pipe(
  /*#__PURE__*/ Schema.decodeTo(
    /*#__PURE__*/ Schema.TemplateLiteralParser([Schema.FiniteFromString, ".", Schema.String]),
  ),
)

/** Where a read found its value. `network`: loaded for this read. `cache`: fresh in
 * memory. `stale-cache`: in memory past its time. `stored`: from the store, after a
 * reload or in another tab. The last two are loaded again behind what they show.
 *
 * @since 0.1.0
 * @category Cache
 */
export const CacheSource = /*#__PURE__*/ Schema.Literals(["network", "cache", "stale-cache", "stored"])
export type CacheSource = typeof CacheSource.Type

/** Milliseconds a value stays fresh: a finite number on the wire, or `null` for `Infinity`
 * (fresh until explicitly invalidated), because JSON cannot represent `Infinity`. */
const FreshFor = /*#__PURE__*/ Schema.NullOr(Schema.Finite).pipe(
  /*#__PURE__*/ Schema.decodeTo(Schema.Number, {
    decode: /*#__PURE__*/ SchemaGetter.transform((value) => (value === null ? Number.POSITIVE_INFINITY : value)),
    encode: /*#__PURE__*/ SchemaGetter.transform((value) => (value === Number.POSITIVE_INFINITY ? null : value)),
  }),
)

/** How much longer a value is fresh, and may be drawn at all (`null`: as long as
 * nothing replaces it), in milliseconds from when it is told: relative, so two
 * machines' clocks never have to agree.
 *
 * @since 0.1.0
 * @category Cache
 */
export const Lifetime = /*#__PURE__*/ Schema.Struct({
  freshFor: FreshFor,
  usableFor: /*#__PURE__*/ Schema.NullOr(Schema.Finite),
})
export type Lifetime = typeof Lifetime.Type

/** No time left: what is told of a value nobody may reuse.
 *
 * @since 0.1.0
 * @category Cache
 */
export const spent: Lifetime = { freshFor: 0, usableFor: 0 }

/** The time a lifetime told at `at` has left at `now`, by one clock.
 *
 * @since 0.1.0
 * @category Cache
 */
export const remainingAt = (lifetime: Lifetime, at: number, now: number): Lifetime => {
  const passed = Math.max(0, now - at)
  return {
    freshFor: Math.max(0, lifetime.freshFor - passed),
    usableFor: Option.getOrNull(
      Option.map(Option.fromNullOr(lifetime.usableFor), (left) => Math.max(0, left - passed)),
    ),
  }
}

/** What a read of the cache answers: the value, where it was found, its version,
 * whether it is kept and may be stored, how long it may be reused from `at`, and the
 * keys it was built from.
 *
 * @since 0.1.0
 * @category Cache
 */
export const CacheRead = /*#__PURE__*/ Schema.Struct({
  data: Schema.Unknown,
  source: CacheSource,
  /** Store reads always carry a revision. A projected or restored screen may lack one. */
  version: /*#__PURE__*/ Schema.optional(Schema.String),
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
  builtFrom: /*#__PURE__*/ Schema.Array(Schema.String),
  /** The exact inputs observed by a one-shot read, including any known indirect
   * inputs. When omitted its direct dependencies are the observations. The SSR
   * boundary chooses which keys may be disclosed and which travel as query names. */
  inputs: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(Schema.String)),
})
export type CacheRead = typeof CacheRead.Type
export const inputsOfRead = (answer: Pick<CacheRead, "inputs" | "builtFrom">): ReadonlyArray<string> =>
  answer.inputs ?? answer.builtFrom

/** Any schema a cached value is decoded and encoded with, its types erased.
 *
 * @since 0.1.0
 * @category Cache
 */
export type Codec = Schema.Codec<unknown, unknown>

/** A committed value's version and absolute reuse deadline on this device.
 *
 * @since 0.1.0
 * @category Cache
 */
export const SnapshotStamp = /*#__PURE__*/ Schema.Struct({
  version: VersionToken,
  usableUntil: /*#__PURE__*/ Schema.NullOr(Schema.Number),
  epochs: /*#__PURE__*/ Schema.Record(Schema.String, VersionToken),
})
export type SnapshotStamp = typeof SnapshotStamp.Type

/** How a read goes, as data: how long what it holds is fresh, and whether to load
 * anyway.
 *
 * @since 0.1.0
 * @category Cache
 */
export const ReadTiming = /*#__PURE__*/ Schema.Struct({
  staleMillis: Schema.Number,
  force: Schema.Boolean,
})
export type ReadTiming = typeof ReadTiming.Type

/** A shared load failed and the reader has no schema proving that failure is its own.
 *
 * @since 0.1.0
 * @category Cache
 */
export class IncompatibleLoadFailure
  extends /*#__PURE__*/ Schema.TaggedError<IncompatibleLoadFailure>()("IncompatibleLoadFailure", { key: DataKey }) {}

/** A load a read started with its own services, as the read sees it. */
export interface LentLoad {
  /** Identifies this execution across replacement fibers.
   * @since 0.3.0
   */
  readonly execution: symbol
  readonly fiber: Fiber.Fiber<unknown, unknown>
  /** Ends the load if no reader waits for it now, and takes it from its key in the
   * same step, so the next read of the key starts a load of its own. A load another
   * reader waits for goes on. */
  readonly abandon: Effect.Effect<void>
}

/** A read: its timing, and what it runs (the load, and what is asked of it once it
 * ends), which are Effects and functions, not data.
 *
 * @since 0.1.0
 * @category Cache
 */
export interface ReadOptions extends ReadTiming {
  readonly [queryTags]?: ReadonlyArray<string> | undefined
  readonly [cacheOwner]?: object | undefined
  /** Sharing a loader's value codec does not share its failure contract. */
  readonly [cacheFailureOwner]?: object | undefined
  readonly load: Effect.Effect<unknown, unknown>
  /** Told of the load this read's `load` runs in, as the read starts it, before
   * anything else can happen: not when the read joins a load another started. What a
   * read that lends that load its services (a query's `define`) ends or waits for. */
  readonly onLoad?: ((load: LentLoad) => void) | undefined
  /** Observe an existing producer when joining it. Only its creator gets `onLoad`.
   * @since 0.3.0
   */
  readonly onJoin?: (load: LentLoad) => Effect.Effect<void>
  /** Keeps the value in the store too, encoded with this schema. */
  readonly schema?: Codec | undefined
  /** Asked once a load ends: what the response said of its timing. */
  readonly freshness?: (() => Option.Option<Freshness>) | undefined
  /** Names the value answers to besides its key, for `expire`. */
  readonly tags?: ((data: unknown) => ReadonlyArray<string>) | undefined
}

/** The keys made old together. The router reloads the visible keys in either
 * kind of batch. An explicit expiry also forces HTTP revalidation. */
export const ExpiryBatch = /*#__PURE__*/ Schema.Struct({
  /** Whether expiry was explicit or followed a dependency. */
  cause: /*#__PURE__*/ Schema.Literals(["explicit", "dependency"]),
  /** Affected keys. An explicit expiry can include tags and query families with no current entry. */
  keys: /*#__PURE__*/ Schema.Array(Schema.String),
  /** Explicit inputs before matching tags, families and dependents. */
  requested: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Array(Schema.String)),
})
export type ExpiryBatch = typeof ExpiryBatch.Type
