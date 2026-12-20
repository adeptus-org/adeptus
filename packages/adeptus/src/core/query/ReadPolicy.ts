import { Context, MutableRef, Option, type Ref } from "effect"
import type { Lifetime } from "../cache/CacheContract"
import type { Freshness } from "../cache/Freshness"

/**
 * Where the reads of a scope say they saw a response nobody may keep (`no-store`):
 * a server's request provides one, and reads it before it writes its headers. It is
 * set even by a fetch that later fails, and stays set. None where nobody asks.
 */
export const NoStoreSeen = /*#__PURE__*/ Context.Reference<Option.Option<MutableRef.MutableRef<boolean>>>(
  "adeptus/NoStoreSeen",
  {
    defaultValue: () => Option.none(),
  },
)

/** Marks it, where it is provided. Synchronous: a fetch's `respond` is. */
export const markNoStore = (seen: Option.Option<MutableRef.MutableRef<boolean>>) => {
  if (Option.isSome(seen)) MutableRef.set(seen.value, true)
}

/** What a load read of one entry: whether it may be kept, its version then, and the
 * time its answer had left when it was read. */
export interface Read {
  /** The inputs observed by this very response, possibly through other queries. */
  readonly inputs: ReadonlyArray<string>
  readonly keep: boolean
  /** Revision replaced by the first load in this chain, if any. */
  readonly previous?: string | undefined
  readonly version: string
  readonly lifetime: Lifetime
  /** When `lifetime` was told, by this machine's clock. */
  readonly at: number
}

/** Only the observations travel with a failed producer. Every reader that
 * recovers the failure depends on them, even if it joined after they were made. */
export class FailedInputs extends Context.Service<
  FailedInputs,
  { readonly noStore: boolean; readonly names: ReadonlyArray<string>; readonly reads: ReadonlyMap<string, Read> }
>()("adeptus/FailedInputs") {}

/** Every timed invocation provides fresh collectors. Child fetches inherit them
 * until a nested Store read starts its own attempt. Direct calls have no Store. */
export class QueryAttempt
  extends /*#__PURE__*/ Context.Service<
    QueryAttempt,
    {
      readonly reads: Ref.Ref<ReadonlyMap<string, Read>>
      /** Names without a committed result, in addition to versioned inputs. */
      readonly recovered: MutableRef.MutableRef<ReadonlyArray<string>>
      readonly remote: Ref.Ref<Option.Option<Freshness>>
    }
  >()("adeptus/QueryAttempt") {}
