import { Data } from "effect"
import type { Effect, Option } from "effect"
import type { LoadPlan } from "../../loads/Plan"
import type { DataKey, RouteId } from "../../Ids"
import type { LoadDefect } from "../../errors"
import type { CacheRead, Lifetime } from "../../store/Store"
import type { Found, LoadErrorData, Source } from "../screen/State"

// The shapes of a read: what a key is read with, and what a level was drawn with.

/** A branch can also draw a projected value that never entered the cache. */
export type BranchAnswer = Omit<CacheRead, "source"> & { readonly source: Source }

/** A failed refresh can keep a previous answer. A projection has none to keep. */
export type Revalidation = Data.TaggedEnum<{
  Refresh: {}
  Confirm: { readonly fail: (error: LoadErrorData) => Effect.Effect<void> }
}>
export const Revalidation = /*#__PURE__*/ Data.taggedEnum<Revalidation>()

/** A prepared load attached to the branch that lends it its services. */
export interface KeyRead extends LoadPlan {
  readonly owner: Found
  readonly keyError: Option.Option<LoadDefect>
}

/** The read a level of a Ready screen was drawn with: its key, its value, and whether
 * anybody may keep it (false for a `no-store` answer). */
export interface LevelRead {
  readonly routeId: RouteId
  readonly key: DataKey
  readonly data: unknown
  /** Whether its response lets anybody keep it. */
  readonly storable: boolean
  readonly version?: string | undefined
  /** The time its answer had left as it was read, at `at`. */
  readonly lifetime: Lifetime
  readonly at: number
  /** Direct and transitive inputs observed by the revision used for this screen. */
  readonly inputs: ReadonlyArray<string>
}
