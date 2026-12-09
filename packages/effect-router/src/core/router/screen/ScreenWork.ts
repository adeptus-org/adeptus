import { Context, Effect, FiberSet, Layer } from "effect"

// The work behind the screen on display: interrupted when another screen takes its place.

export class ScreenWork extends Context.Service<ScreenWork, {
  readonly fibers: FiberSet.FiberSet<unknown, unknown>
}>()("effect-router/router/ScreenWork") {}

export const layer = Layer.effect(ScreenWork, Effect.map(FiberSet.make<unknown, unknown>(), (fibers) => ({ fibers })))
