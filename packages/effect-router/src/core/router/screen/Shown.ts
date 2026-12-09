import { Context, Effect, Layer, Ref } from "effect"

// Which navigation took the screen last: a navigation that started earlier never takes
// it after, and the levels it mounted are kept only while it holds it.

export class LastShown extends Context.Service<LastShown, {
  readonly shown: Ref.Ref<number>
}>()("effect-router/router/LastShown") {}

export const layer = Layer.effect(LastShown, Effect.map(Ref.make(0), (shown) => ({ shown })))
