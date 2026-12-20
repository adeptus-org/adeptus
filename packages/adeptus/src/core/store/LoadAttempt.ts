import { Context } from "effect"
import type { Option, Scope } from "effect"
import type { DataKey } from "../Ids"
import type { Freshness } from "../cache/Freshness"

export interface Report {
  readonly reads: ReadonlyMap<string, string>
  readonly recovered: ReadonlyArray<string>
  readonly inputs: ReadonlyArray<string>
  readonly freshness: Option.Option<Freshness>
}

/** Bound by the Store to this invocation of a loader. A nested read or a retry
 * gets its own recipient, even when readers share the same load options. */
export const LoadAttempt = /*#__PURE__*/ Context.Reference<
  | {
      /** Nested reads keep their inputs live through this producer’s decision. */
      readonly scope: Scope.Scope
      readonly key: DataKey
      readonly force: boolean
      readonly cache: RequestCache
      readonly complete: (report: Report) => void
    }
  | undefined
>("adeptus/Store/LoadAttempt", { defaultValue: () => undefined })
