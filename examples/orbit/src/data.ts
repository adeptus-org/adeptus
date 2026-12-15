import { Layer, Schema } from "effect"
import { Query } from "@adeptus/core"
import { SatelliteId } from "./live/protocol"

export const vehicle = {
  aura: { name: "Aura", agency: "NASA", altitude: 705, speed: 7.5, inclination: 98.2, color: "#b29aff" },
  terra: { name: "Terra", agency: "NASA", altitude: 685, speed: 7.51, inclination: 98.1, color: "#6ad5f1" },
  noaa: { name: "NOAA-20", agency: "NOAA", altitude: 824, speed: 7.44, inclination: 98.7, color: "#fdba80" },
  sentinel: { name: "Sentinel-2B", agency: "ESA", altitude: 786, speed: 7.46, inclination: 98.6, color: "#8adebd" },
  landsat: { name: "Landsat 9", agency: "USGS", altitude: 705, speed: 7.5, inclination: 98.2, color: "#f389a7" },
  suomi: { name: "Suomi NPP", agency: "NOAA", altitude: 824, speed: 7.44, inclination: 98.7, color: "#81a9f7" },
} satisfies Record<SatelliteId, object>

export class OrbitError extends Schema.TaggedError<OrbitError>()("OrbitError", { message: Schema.String }) {}
export const Scenario = Schema.Literals([
  "normal",
  "reverse",
  "once",
  "client",
  "cacheable",
  "zero",
  "random",
  "slow",
  "fault",
])
export type Scenario = typeof Scenario.Type
export const Pass = Schema.Struct({
  station: Schema.String,
  code: Schema.String,
  at: Schema.Number,
  duration: Schema.Number,
})
export type Pass = typeof Pass.Type
export const Packet = Schema.Struct({ at: Schema.Number, elapsed: Schema.Number, reading: Schema.String })
export type Packet = typeof Packet.Type

export class Mission extends Query.Service<Mission>()("orbit/mission", {
  success: Schema.Record(SatelliteId, Schema.Struct({ orbit: Schema.Number, station: Schema.String })),
  staleTime: "2 minutes",
  error: OrbitError,
}) {}
export class Passes extends Query.Service<Passes>()("orbit/passes", {
  args: { id: SatelliteId },
  success: Schema.Array(Pass),
  error: OrbitError,
  staleTime: "30 seconds",
}) {}
const packet = {
  args: { mode: Scenario, run: Schema.String.check(Schema.isMaxLength(10)) },
  success: Packet,
  error: OrbitError,
}
export class Attitude extends Query.Service<Attitude>()("orbit/attitude", { ...packet, staleTime: "1 minute" }) {}
export class Thermal extends Query.Service<Thermal>()("orbit/thermal", {
  ...packet,
  // A disconnected temperature sensor answers its endpoint with 503.
  error: OrbitError.annotate({ httpApiStatus: 503 }),
  freshness: "http",
  whenStale: "wait",
}) {}
export class Spectrum extends Query.Service<Spectrum>()("orbit/spectrum", { ...packet, freshness: "http" }) {}

const onTransportError = () => new OrbitError({ message: "The ground station isn’t responding." })
export const missionApi = Query.endpoint(Mission, { path: "/lab-api/mission", onTransportError })
export const passesApi = Query.endpoint(Passes, { path: "/lab-api/passes", onTransportError })
export const attitudeApi = Query.endpoint(Attitude, { path: "/lab-api/attitude", onTransportError })
export const thermalApi = Query.endpoint(Thermal, { path: "/lab-api/thermal", onTransportError })
export const spectrumApi = Query.endpoint(Spectrum, { path: "/lab-api/spectrum", onTransportError })
export const client = Layer.mergeAll(
  Mission.toLayer(missionApi.fetch),
  Passes.toLayer(passesApi.fetch),
  Attitude.toLayer(attitudeApi.fetch),
  Thermal.toLayer(thermalApi.fetch),
  Spectrum.toLayer(spectrumApi.fetch),
)
