import { Schema } from "effect"
import { Journal } from "@adeptus/core"

export const RunId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,96}$/))
export const batchSize = 512
export const RunBatch = Schema.Struct({
  runId: RunId,
  writer: RunId,
  events: Schema.NonEmptyArray(Journal.RouterEvent).check(Schema.isMaxLength(batchSize)),
  dropped: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type RunBatch = typeof RunBatch.Type
export const RunPage = Schema.Struct({
  writer: RunId,
  cursor: Schema.Int,
  truncated: Schema.Boolean,
  dropped: Schema.Int,
  events: Schema.Array(Journal.RouterEvent),
})
