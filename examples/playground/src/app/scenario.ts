import { Context, Layer, Ref, Schema } from "effect"

/** What the next request to the server does: the panel's choice. */
export const Scenario = Schema.Literals(["success", "origin", "destination", "action"])
export type Scenario = typeof Scenario.Type

/** What the next project load does. The demo's panel sets it; a test sets its own. */
export class NextScenario extends Context.Service<NextScenario, Ref.Ref<Scenario>>()("demo/NextScenario") {
  static readonly layer = Layer.effect(NextScenario, Ref.make<Scenario>("success"))
}
