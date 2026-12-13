import type { Effect, Option } from "effect"
import type * as Query from "../../query/Query"
import type * as Freshness from "../../cache/Freshness"
import type { DataKey, RouteId } from "../../Ids"
import type { LoadDefect } from "../../errors"
import type { Codec, Lifetime } from "../../store/Store"
import type { Found } from "../screen/State"

// The shapes of a read: what a key is read with, and what a level was drawn with.

/** What a key is read with: its load, its timing, its schema and its tags. */
export interface KeyRead {
  readonly owner: Found
  readonly key: DataKey
  readonly keyError: Option.Option<LoadDefect>
  readonly staleMillis: number
  /** The load, with an abort signal for it, and whether the read forces it past what
   * any cache holds (an HTTP cache too: `cache: "no-cache"`). */
  readonly load: (signal: AbortSignal, force: boolean) => Effect.Effect<unknown, unknown, unknown>
  /** Keeps the value in the store's storage too, encoded with it. */
  readonly schema: Option.Option<Codec>
  readonly failure?: Query.Metadata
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
  readonly inputs?: ReadonlyArray<string>
}
