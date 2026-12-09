import { Context, Effect, FiberSet, Layer } from "effect"
import { detached } from "../../effect/services"

// What the history or the renderer starts from their own callbacks (a dropped request,
// a press the browser aborts), run in the router's scope and ended with it. Detached:
// each starts its own trace.

export class HistoryWork extends Context.Service<HistoryWork, {
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => unknown
}>()("effect-router/router/HistoryWork") {}

export const layer = Layer.effect(HistoryWork, Effect.map(detached(FiberSet.makeRuntime<never>()), (fork) => ({ fork })))
