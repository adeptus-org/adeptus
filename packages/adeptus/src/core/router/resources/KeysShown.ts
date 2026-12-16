import { Context, Effect, Option } from "effect"
import { pageOf } from "../screen/Parts"
import { matchOf } from "../screen/Matches"
import type { MatchId } from "../../Ids"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import * as Wiring from "../../effect/Wiring"

// The keys the screen shows now: each part's own key and those its resources are bound to.

/** What a part on screen shows: its own key and those its resources are bound to. */
export interface Shown {
  /** The match the part was mounted for. */
  readonly match: MatchId
  readonly keys: ReadonlySet<string>
}

/** The keys the screen shows now. */
export interface Keys {
  /** A screen policy belongs to one router, even when its store is shared. */
  readonly owner: symbol
  /** What each part on screen shows now. */
  readonly shownNow: () => ReadonlyArray<Shown>
  /** Every key the screen shows now. */
  readonly visibleKeys: () => ReadonlyArray<string>
  /** Whether the screen shows a key now. */
  readonly visibleKey: (key: string) => boolean
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now } = yield* ScreenState
  const { boundKeys } = yield* Owners
  const parts = (): ReadonlyArray<Part> => {
    const screen = now().screen
    return [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
  }
  const keysOf = (part: Part) => [part.key, ...boundKeys(part)]
  /** What each part on screen shows now. */
  const shownNow = (): ReadonlyArray<Shown> =>
    parts().map((part) => ({ match: matchOf(part), keys: new Set(keysOf(part)) }))
  /** Every key the screen shows now. */
  const visibleKeys = () => parts().flatMap(keysOf)
  /** Whether the screen shows a key now. */
  const visibleKey = (key: string) => parts().some((part) => keysOf(part).some((visible) => visible === key))
  return KeysShown.of({ owner: Symbol("adeptus/router"), shownNow, visibleKeys, visibleKey })
})

/** The keys the screen shows now. */
export class KeysShown extends /*#__PURE__*/ Context.Service<KeysShown, Keys>()("adeptus/router/KeysShown") {}

export const piece = /*#__PURE__*/ Wiring.piece(KeysShown, make())
