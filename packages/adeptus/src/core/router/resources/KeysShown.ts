import { Context, Effect, Layer, Option } from "effect"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"

// The keys the screen shows now: each part's own key and those its resources are bound to.

/** What a part on screen shows: its own key and those its resources are bound to. */
export interface Shown {
  readonly params: object
  readonly keys: ReadonlySet<string>
}

export const make = Effect.fnUntraced(function*() {
  const { now } = yield* ScreenState
  const { boundKeys } = yield* Owners
  const parts = (): ReadonlyArray<Part> => {
    const screen = now().screen
    return [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
  }
  const keysOf = (part: Part) => [part.key, ...boundKeys(part)]
  /** What each part on screen shows now. */
  const shownNow = (): ReadonlyArray<Shown> => parts().map((part) => ({ params: part.params, keys: new Set(keysOf(part)) }))
  /** Every key the screen shows now. */
  const visibleKeys = () => parts().flatMap(keysOf)
  /** Whether the screen shows a key now. */
  const visibleKey = (key: string) => parts().some((part) => keysOf(part).some(visible => visible === key))
  return { shownNow, visibleKeys, visibleKey }
})

/** The keys the screen shows now. */
export class KeysShown extends Context.Service<KeysShown, Effect.Success<ReturnType<typeof make>>>()("adeptus/router/KeysShown") {}

export const layer = Layer.effect(KeysShown, make())
