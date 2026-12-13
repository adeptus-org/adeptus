import { Schema } from "effect"

export const ids = ["aura", "terra", "noaa", "sentinel", "landsat", "suomi"] as const
export const SatelliteId = Schema.Literals(ids)
export type SatelliteId = typeof SatelliteId.Type

export const Sample = Schema.Struct({
  at: Schema.Natural,
  signal: Schema.Finite,
  latency: Schema.Natural,
  rate: Schema.Finite,
  battery: Schema.Natural,
  status: Schema.Literals(["nominal", "degraded"]),
})
export type Sample = typeof Sample.Type

export const Frame = Schema.Struct({
  sequence: Schema.Natural,
  samples: Schema.Record(SatelliteId, Sample),
  replay: Schema.Boolean,
})
export type Frame = typeof Frame.Type

export const Shared = Schema.Struct({
  version: Schema.Natural,
  note: Schema.String,
  events: Schema.Array(Schema.Struct({ at: Schema.Natural, text: Schema.String, version: Schema.Natural })),
})
export type Shared = typeof Shared.Type
export const initialShared: Shared = { version: 0, note: "", events: [] }

export const Edit = Schema.Struct({
  version: Schema.Natural,
  note: Schema.String.check(Schema.isMaxLength(180)),
})
export const Update = Schema.Struct({
  result: Schema.Literals(["sync", "saved", "conflict", "invalid"]),
  peers: Schema.Natural,
  shared: Shared,
})
export type Update = typeof Update.Type

const State = Schema.Literals(["connecting", "online", "offline", "paused"])
const channels = { sse: State, ws: State }
export type Channel = keyof typeof channels
export const Link = Schema.Struct({
  ...channels,
  sequence: Schema.Natural,
  replayed: Schema.Natural,
  gaps: Schema.Natural,
  peers: Schema.Natural,
})
export type Link = typeof Link.Type

export const eventsPath = "/orbit/telemetry"
export const socketPath = "/orbit/ops"
