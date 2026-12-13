import { Data } from "effect"
import type { Effect, Option } from "effect"
import type * as Query from "../../query/Query"
import type * as Freshness from "../../cache/Freshness"
import type { DataKey, RouteId } from "../../Ids"
import type { LoadDefect } from "../../errors"
import type { CacheRead, Codec, Lifetime } from "../../store/Store"
import type { Found, LoadErrorData, Source } from "../screen/State"

// The shapes of a read: what a key is read with, and what a level was drawn with.

/** A branch can also draw a projected value that never entered the cache. */
export type BranchAnswer = Omit<CacheRead, "source"> & { readonly source: Source }

/** A failed refresh can keep a previous answer. A projection has none to keep. */
export type Revalidation = Data.TaggedEnum<{
  Refresh: {}
  Confirm: { readonly fail: (error: LoadErrorData) => Effect.Effect<void> }
}>
export const Revalidation = Data.taggedEnum<Revalidation>()

/** A query carries both schemas. A loader can share its value schema, but
 * only its own route can interpret an unchecked failure. */
export type ReadContract = Data.TaggedEnum<{
  Query: { readonly definition: Query.Metadata }
  Loader: { readonly schema: Option.Option<Codec> }
}>
export const ReadContract = Data.taggedEnum<ReadContract>()

/** What a key is read with: its load, its timing, its schema and its tags. */
export interface KeyRead {
  readonly owner: Found
  readonly key: DataKey
  readonly keyError: Option.Option<LoadDefect>
  readonly staleMillis: number
  /** The load, with an abort signal for it, and whether the read forces it past what
   * any cache holds (an HTTP cache too: `cache: "no-cache"`). */
  readonly load: (signal: AbortSignal, force: boolean) => Effect.Effect<unknown, unknown, unknown>
  readonly contract: ReadContract
  readonly freshness: () => Option.Option<Freshness.Freshness>
  readonly tags: (data: unknown) => ReadonlyArray<string>
}

/** The read a level of a Ready screen was drawn with: its key, its value, and whether
 * anybody may keep it (false for a `no-store` answer). */
export interface LevelRead {
  readonly routeId: RouteId
  readonly key: DataKey
  readonly data: unknown
  readonly keep: boolean
  /** Whether its response lets anybody keep it. */
  readonly storable: boolean
  readonly version?: string | undefined
  /** The time its answer had left as it was read, at `at`. */
  readonly lifetime: Lifetime
  readonly at: number
  /** The keys its answer was built from. */
  readonly builtFrom: ReadonlyArray<string>
  /** Query keys observed by this revision of a one-shot read. */
  readonly inputs: ReadonlyArray<string>
}
