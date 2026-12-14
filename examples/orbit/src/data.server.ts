import { Clock, Effect, Layer, Record } from "effect"
import { Attitude, Mission, OrbitError, vehicle, Passes, Spectrum, Thermal } from "./data"
import { ids } from "./live/protocol"
import { delays, spectrumPolicy } from "./timing/delays"
import { Sensor } from "./timing/model"
import { measure } from "./timing/server"

const stations = [
  ["Svalbard", "SVA"],
  ["Fairbanks", "FAI"],
  ["Cotopaxi", "COT"],
  ["Punta Arenas", "PUQ"],
  ["Troll", "TRL"],
  ["Kiruna", "KIR"],
] as const

const receive = (args: typeof Attitude.args.Type, index: 0 | 1 | 2, reading: string) =>
  Effect.gen(function* () {
    const { mode, run } = args
    const delay = delays(mode, run)[index]
    const start = yield* Clock.currentTimeMillis
    yield* Effect.sleep(delay)
    yield* Effect.fail(new OrbitError({ message: "Temperature sensor disconnected" })).pipe(
      Effect.when(Effect.succeed(mode === "fault" && index === 1)),
    )
    const at = yield* Clock.currentTimeMillis
    return { at, elapsed: at - start, reading }
  }).pipe(measure(Sensor.literals[index]), Effect.withSpan("orbit.receive"))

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
  Attitude.toLayer((args) => receive(args, 0, "98.2°")),
  Thermal.toLayer((args, { respond }) =>
    Effect.gen(function* () {
      respond(new Headers({ "Cache-Control": "private, max-age=8, must-revalidate" }))
      return yield* receive(args, 1, "18.6 °C")
    }),
  ),
  Spectrum.toLayer((args, { respond }) =>
    Effect.gen(function* () {
      respond(new Headers({ "Cache-Control": spectrumPolicy(args.mode) }))
      return yield* receive(args, 2, "8.2 GHz")
    }),
  ),
)
