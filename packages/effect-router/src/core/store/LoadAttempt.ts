import { Context } from "effect"
import type { Option } from "effect"
import type { Freshness } from "../cache/Freshness"

export interface Report {
  readonly reads: ReadonlyMap<string, string>
  readonly inputs?: ReadonlyArray<string>
  readonly freshness?: () => Option.Option<Freshness>
}

/** Bound by the Store to this invocation of a loader. A nested read or a retry
 * gets its own recipient, even when readers share the same load options. */
export const LoadAttempt = Context.Reference<{
  readonly key: string
  readonly complete: (report: Report) => void
} | undefined>("effect-router/Store/LoadAttempt", { defaultValue: () => undefined })
