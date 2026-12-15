import { Boolean as Bool, DateTime, Match, Option } from "effect"
import type { Connection, ConnectionModel, TransportRecord } from "../Connections"
import { transportName, transportNames } from "../TraceDetails"

export const channelLabel = transportName
export const protocolName = (channel: Connection) => transportNames[channel.transport]
export const channelIcon = (channel: Connection) =>
  ({ sse: "connections", websocket: "websocket" } as const)[channel.transport]
const states = {
  open: "Open",
  connecting: "Connecting",
  closed: "Closed",
  reconnecting: "Reconnecting",
  unknown: "Unknown",
}
export const stateLabel = (state: Connection["state"]) => states[state]

export const offsetLabel = (ms: number) => `+${(ms / 1000).toFixed(3)} s`
export const durationLabel = (ms: number) =>
  Bool.match(ms >= 1000, {
    onTrue: () => `${(ms / 1000).toFixed(3)} s`,
    onFalse: () => `${Number(ms.toFixed(2))} ms`,
  })
export const utcLabel = (at: number) =>
  Option.match(DateTime.make(at), {
    onSome: (time) => DateTime.formatIso(time).slice(11, 23),
    onNone: () => "—",
  })

export const sequenceLabel = ({ firstSequence, lastSequence }: TransportRecord) =>
  Match.value([firstSequence, lastSequence] as const).pipe(
    Match.when([Match.number, Match.number], ([a, b]) =>
      Bool.match(a === b, { onTrue: () => String(a), onFalse: () => `${a} – ${b}` }),
    ),
    Match.orElse(() => "—"),
  )

export const phases = {
  connecting: ["unplug", "Connecting"],
  open: ["check", "Open"],
  closed: ["pause", "Closed"],
  reconnecting: ["refresh", "Reconnecting"],
  activity: ["history", "Activity"],
  gap: ["scan", "Sequence gap"],
} as const

export const timestamp = (model: ConnectionModel, at: number) =>
  Bool.match(model.partial, {
    onTrue: () => utcLabel(at),
    onFalse: () => offsetLabel(at - model.startAt),
  })
