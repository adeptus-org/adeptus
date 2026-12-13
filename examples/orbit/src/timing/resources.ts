import { Match } from "effect"
import { type ResourceDelivery, Route } from "@adeptus/core"
import { Attitude, type Scenario, Spectrum, Thermal } from "../data"

// Only the deferred delivery policy changes. The HTTP response decides
// whether the result may be stored, independently of that choice.
const spectrumDelivery = Match.type<Scenario>().pipe(
  Match.withReturnType<ResourceDelivery>(),
  Match.when("once", () => "hydrate-no-store"),
  Match.when("client", () => "client"),
  Match.orElse(() => "auto"),
)

export const sensors = (args: typeof Spectrum.args.Type) => ({
  attitude: Route.query(Attitude, args),
  thermal: Route.query(Thermal, args),
  spectrum: Route.query(Spectrum, args, { delivery: spectrumDelivery(args.mode) }),
})
