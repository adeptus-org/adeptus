import { Clock, Effect, Layer, Match, Record } from "effect"
import { Attitude, Mission, OrbitError, vehicle, Passes, type Scenario, Spectrum, Thermal } from "./data"
import { ids } from "./live/protocol"

const stations = [
  ["Svalbard", "SVA"],
  ["Fairbanks", "FAI"],
  ["Cotopaxi", "COT"],
  ["Punta Arenas", "PUQ"],
  ["Troll", "TRL"],
  ["Kiruna", "KIR"],
] as const

const receive = Effect.fn("orbit.receive")(function* (mode: Scenario, index: number, reading: string) {
  const delay = Match.value(mode).pipe(
    Match.when("slow", () => [950, 2600, 5100]),
    Match.when("reverse", () => [1650, 940, 260]),
    Match.orElse(() => [340, 930, 1820]),
  )[index]
  const start = yield* Clock.currentTimeMillis
  yield* Effect.sleep(delay)
  yield* Effect.fail(new OrbitError({ message: "Sensor térmico desconectado" })).pipe(
    Effect.when(Effect.succeed(mode === "fault" && index === 1)),
  )
  const at = yield* Clock.currentTimeMillis
  return { at, elapsed: at - start, reading }
})

export const reads = Layer.mergeAll(
  Mission.toLayer(() =>
    Effect.succeed(
      Record.map(vehicle, (_, id) => ({
        orbit: 42790 + 634 * ids.indexOf(id),
        station: stations[ids.indexOf(id)][0],
      })),
    ),
  ),
  Passes.toLayer(({ id }) =>
    Effect.gen(function* () {
      yield* Effect.sleep(760)
      const now = yield* Clock.currentTimeMillis
      return [8, 31, 58, 97].map((minutes, i) => {
        const [station, code] = stations[(ids.indexOf(id) + i) % stations.length]
        return { station, code, at: now + minutes * 60000, duration: 5 + (((i + ids.indexOf(id)) * 7) % 8) }
      })
    }),
  ),
  Attitude.toLayer(({ mode }) => receive(mode, 0, "98,2°")),
  Thermal.toLayer(({ mode }, { respond }) =>
    Effect.gen(function* () {
      respond(new Headers({ "Cache-Control": "private, max-age=8, must-revalidate" }))
      return yield* receive(mode, 1, "18,6 °C")
    }),
  ),
  Spectrum.toLayer(({ mode }, { respond }) =>
    Effect.gen(function* () {
      respond(new Headers({ "Cache-Control": "no-store" }))
      return yield* receive(mode, 2, "8,2 GHz")
    }),
  ),
)
