import { Context, Effect, Layer, Schema } from "effect"
import { SegmentedControl, Switch } from "effect-router-ui"

export const Metric = Schema.Literals(["signal", "latency", "rate"])
export type Metric = typeof Metric.Type
const makeControls = Effect.gen(function* () {
  const metric = yield* SegmentedControl.make<Metric>({ id: "monitor-metric", value: "signal" })
  const tracks = yield* Switch.make({ id: "orbit-lines", checked: true })
  return { metric, tracks }
})
export class Controls extends Context.Service<Controls, Effect.Success<typeof makeControls>>()("orbit/Controls") {
  static readonly layer = Layer.effect(Controls, makeControls)
}
