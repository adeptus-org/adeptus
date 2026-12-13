import { Schema } from "effect"

export const Sensor = Schema.Literals(["attitude", "thermal", "spectrum"])
export type Sensor = typeof Sensor.Type

/** Relative to the start of this render, in milliseconds on the server's monotonic clock. */
export const TraceRead = Schema.Struct({
  sensor: Sensor,
  start: Schema.Natural,
  end: Schema.Natural,
  outcome: Schema.Literals(["success", "failure"]),
})
export type TraceRead = typeof TraceRead.Type
export const TraceReport = Schema.Struct({ reads: Schema.Array(TraceRead) })
export type TraceReport = typeof TraceReport.Type
