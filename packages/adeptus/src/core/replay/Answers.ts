import { Context, Option } from "effect"
import type { Schema } from "effect"
import type { DataKey } from "../Ids"
import type { Outcome } from "../journal/Event"

/**
 * Answers a router gives its loaders instead of calling them: a replay's, recorded
 * before. By key, in the order they were given; none, the loader is called. The default
 * has none, so a router made without them calls every loader.
 */
export interface RecordedAnswer {
  readonly outcome: Outcome
  readonly millis: number
  readonly data?: Schema.Json | undefined
  readonly error?: Schema.Json | undefined
}

export interface RecordedAnswers {
  readonly next: (key: DataKey) => Option.Option<RecordedAnswer>
}

export const none: RecordedAnswers = { next: () => Option.none() }

export const RecordedAnswers = /*#__PURE__*/ Context.Reference<RecordedAnswers>("adeptus/RecordedAnswers", {
  defaultValue: () => none,
})
