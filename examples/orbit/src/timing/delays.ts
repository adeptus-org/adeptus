import { Hash, Match } from "effect"
import type { Scenario } from "../data"
import type { Sensor } from "./model"

type Delays = readonly [attitude: number, thermal: number, spectrum: number]

// Seed by URL so SSR and a subsequent browser read run the same experiment.
// Only the latency changes, never the order of declaration or rendering.
const jitter = (sensor: Sensor, run: string) => 250 + (Math.abs(Hash.string(sensor + ":" + run)) % 1651)

export const delays = (mode: Scenario, run: string): Delays =>
  Match.value(mode).pipe(
    Match.when("slow", (): Delays => [950, 2600, 5100]),
    Match.whenOr("reverse", "once", "client", "zero", "cacheable", (): Delays => [1650, 940, 260]),
    Match.when("random", (): Delays => [jitter("attitude", run), jitter("thermal", run), jitter("spectrum", run)]),
    Match.whenOr("normal", "fault", (): Delays => [340, 930, 1820]),
    Match.exhaustive,
  )

export const spectrumPolicy = (mode: Scenario) =>
  Match.value(mode).pipe(
    Match.whenOr("cacheable", "random", () => "private, max-age=8, must-revalidate"),
    Match.when("zero", () => "private, max-age=0, must-revalidate"),
    Match.orElse(() => "no-store"),
  )
