import { Context, Effect, MutableRef, Option } from "effect"
import { Lifetimes } from "./Generations"
import type { Generation } from "./Generations"
import type { ResourceRead } from "../resources/ResourceReads"
import { sameMatch, type Mounted } from "../screen/Matches"
import { MatchHolds, type Holding } from "./MatchHolds"
import { layoutsOf, Screen } from "../screen/State"
import type { Found, ScreenData } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// Which match each part of the screen was mounted for, and what its resources read.

/** A match on display (or about to be): what its resources are bound to, by name. */
export interface Owner {
  readonly found: Found
  readonly generation: Generation
  readonly resources: Map<string, ResourceRead>
  /** Takes the turn of an answer this match receives (even one the Store cannot keep),
   * and says, when asked later, whether it is still the latest it received. */
  readonly receive: () => () => boolean
}

/** The owners of the parts of the screen. */
export interface Owning {
  /** A new owner for a match about to be mounted. A navigation preparing its next
   * screen never changes the visible one's bindings. */
  readonly mountOwner: (found: Found) => Owner
  /** The owner a part was mounted with, while its generation lasts. Includes matches
   * being prepared for a navigation but not yet on display. */
  readonly liveOwner: (part: Mounted) => Option.Option<Owner>
  /** The owner of a part only while the screen shows that part: a retained snapshot
   * confers no right to the branch's services. */
  readonly shownOwner: (screen: ScreenData, part: Mounted) => Option.Option<Owner>
  /** The keys a part of the screen reads besides its own: its resources'. */
  readonly boundKeys: (part: Mounted) => ReadonlyArray<ResourceRead["key"]>
}

/** The owners of the parts of the screen, by the match each was mounted for, as the
 * current generation mounted them. */
export const make = (generation: () => Generation, holds: Holding): Owning => {
  // By the match's id, which the screen's parts carry: an owner is let go once nothing
  // keeps its match (no attempt holds it, and the screen does not show it).
  const mounted = holds.byMatch<Owner>()
  const mountOwner = (found: Found): Owner => {
    const revision = MutableRef.make(0)
    const owner: Owner = {
      found,
      generation: generation(),
      resources: new Map(),
      receive: () => {
        const ticket = MutableRef.incrementAndGet(revision)
        return () => MutableRef.get(revision) === ticket
      },
    }
    mounted.set(found, owner)
    return owner
  }
  const liveOwner = (part: Mounted): Option.Option<Owner> =>
    Option.filter(
      mounted.get(part),
      (owner) => owner.generation === generation() && owner.generation.scope.state._tag !== "Closed",
    )
  const shownOwner = (screen: ScreenData, part: Mounted) =>
    Option.filter(
      liveOwner(part),
      () =>
        (Screen.guards.Ready(screen) && sameMatch(screen, part)) ||
        layoutsOf(screen).some((layout) => sameMatch(layout, part)),
    )
  const boundKeys = (part: Mounted): ReadonlyArray<ResourceRead["key"]> =>
    Option.toArray(liveOwner(part)).flatMap(({ resources }) =>
      Array.from(resources.values()).flatMap((read) =>
        Option.match(read.keyError, { onNone: () => [read.key], onSome: () => [] }),
      ),
    )
  return { mountOwner, liveOwner, shownOwner, boundKeys }
}

/** The owners of the parts of the screen. */
export class Owners extends /*#__PURE__*/ Context.Service<Owners, Owning>()("adeptus/router/Owners") {}

export const piece = /*#__PURE__*/ Wiring.piece(
  Owners,
  /*#__PURE__*/ Effect.gen(function* () {
    const { generation } = yield* Lifetimes
    return make(generation, yield* MatchHolds)
  }),
)
