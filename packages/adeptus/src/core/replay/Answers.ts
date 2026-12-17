import { Context, Option } from "effect"
import type { Effect, Schema } from "effect"
import type { DataKey } from "../Ids"
import type { IncompleteRecording } from "./Scenario"
import type { Outcome } from "../journal/Event"

/** One answer a loader gave in a recording: its outcome, how long it took, and what it
 * answered or failed with, as JSON.
 *
 * @since 0.1.0
 * @category Testing
 */
export interface RecordedAnswer {
  readonly outcome: Outcome
  readonly millis: number
  readonly data?: Schema.Json | undefined
  readonly error?: Schema.Json | undefined
}

/**
 * Supplies answers in order for each key. The default calls the application
 * loader. Replay refuses a missing answer so a test cannot silently fetch it.
 *
 * @since 0.1.0
 * @category Testing
 */
export interface RecordedAnswers {
  /** A strict replay refuses unrecorded work instead of invoking the live loader. */
  readonly missing?: (key: DataKey) => Effect.Effect<never, IncompleteRecording>
  readonly next: (key: DataKey) => Option.Option<RecordedAnswer>
}

export const none: RecordedAnswers = { next: () => Option.none() }

export const RecordedAnswers = /*#__PURE__*/ Context.Reference<RecordedAnswers>("adeptus/RecordedAnswers", {
  defaultValue: () => none,
})
