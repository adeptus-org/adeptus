import { Context, Option, Schema } from "effect"

// A fixed vocabulary prevents application data from becoming span labels.
export const stages = ["services", "match", "body", "guard", "validation", "handler", "encode", "release"] as const
export const Phase = /*#__PURE__*/ Schema.Literals([...stages, "service", "database", "external"])
export type Phase = typeof Phase.Type
export const limit = 32
export const header = "x-adeptus-action-timing"
export const queryHeader = "x-adeptus-query-timing"
const ms = /*#__PURE__*/ Schema.Finite.check(/*#__PURE__*/ Schema.isBetween({ minimum: 0, maximum: 3_600_000 }))
export const ServerTiming = /*#__PURE__*/ Schema.Struct({
  totalMs: ms,
  phases: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.Struct({ phase: Phase, startMs: ms, durationMs: ms })).check(
    /*#__PURE__*/ Schema.isMaxLength(limit),
  ),
})
export type ServerTiming = typeof ServerTiming.Type

const decode = /*#__PURE__*/ Schema.decodeUnknownOption(/*#__PURE__*/ Schema.fromJsonString(ServerTiming), {
  onExcessProperty: "error",
})
export function timingFrom(value: string | null): ServerTiming | undefined {
  if (!value || value.length > 4096) return
  const timing = Option.getOrUndefined(decode(value))
  if (
    timing?.phases.every(
      (part) => Math.round((part.startMs + part.durationMs) * 1000) <= Math.round(timing.totalMs * 1000) + 1,
    )
  )
    return timing
}

// Installed on the fiber running this one enhanced form. Concurrent submits
// never share an identifier, a lookup table, or an ambient "last response".
export const ReceiveTiming = /*#__PURE__*/ Context.Reference<((timing: ServerTiming) => void) | undefined>(
  "adeptus/ReceiveActionTiming",
  { defaultValue: () => undefined },
)
