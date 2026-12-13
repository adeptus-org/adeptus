import { Array, Boolean as Bool, Record } from "effect"
import type { Frame, Sample, SatelliteId } from "./protocol"

// Deterministic simulated RF measurements. Both renderers start at the same
// instant. The first live frame replaces the preview with a rolling minute.
const phase = { aura: 0, terra: 1, noaa: 2, sentinel: 3, landsat: 4, suomi: 5 }
export const telemetryAt = (id: SatelliteId, at: number): Sample => {
  const n = phase[id]
  const t = at / 1000 + 47 * n
  const variation = 6 * Math.sin(t / 8) + 4 * Math.sin(t / 2.6) + 2 * Math.cos(2.2 * t)
  const signal = Math.round(-67 - n * 4 + variation)
  return {
    at,
    signal,
    latency: Math.round(34 + 7 * n - 1.8 * variation),
    rate: Math.round(10 * (64 - 6 * n + 1.5 * variation)) / 10,
    battery: Math.round(84 + 11 * Math.sin(t / 80)),
    status: Bool.match(signal <= -87, { onTrue: () => "degraded" as const, onFalse: () => "nominal" as const }),
  }
}

export const windowSize = 60
export const historyAt = (at = 1_770_000_000_000) =>
  Record.map(phase, (_, id): ReadonlyArray<Sample> =>
    Array.makeBy(windowSize, (index) => telemetryAt(id, at - (windowSize - index - 1) * 1000)),
  )

export const frameAt = (sequence: number, replay: boolean): Frame => ({
  sequence,
  replay,
  samples: Record.map(phase, (_, id) => telemetryAt(id, sequence * 1000)),
})

export const appendFrame = (history: ReturnType<typeof historyAt>, frame: Frame): ReturnType<typeof historyAt> =>
  Record.map(history, (samples, id) => [...samples.slice(1 - windowSize), frame.samples[id]])
