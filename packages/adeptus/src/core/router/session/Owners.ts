import { Context, Effect, Layer, MutableRef, Option } from "effect"
import { Lifetimes } from "./Generations"
import type { Generation } from "./Generations"
import type { ResourceRead } from "../resources/ResourceReads"
import { layoutsOf } from "../screen/State"
import type { Found, ScreenData } from "../screen/State"

// Which match each part of the screen was mounted for, and what its resources read.

/** A match on display (or about to be): what its resources are bound to, by name. */
export interface Owner {
  readonly found: Found
  readonly generation: Generation
  readonly resources: Map<string, ResourceRead>
  /** The latest answer received by this match, even when the Store cannot keep it. */
  readonly revision: MutableRef.MutableRef<number>
}

/** The owners of the parts of the screen, by their params, as the current generation mounted them. */
export const make = (generation: () => Generation) => {
  const mounted = new WeakMap<object, Owner>()
  // A navigation preparing its next screen never changes the visible one's bindings.
  const mountOwner = (found: Found): Owner => {
    const owner: Owner = { found, generation: generation(), resources: new Map(), revision: MutableRef.make(0) }
    mounted.set(found.params, owner)
    return owner
  }
  /** Includes matches being prepared for a navigation but not yet on display. */
  const liveOwner = (part: { readonly params: object }): Option.Option<Owner> =>
    Option.filter(Option.fromUndefinedOr(mounted.get(part.params)), (owner) =>
      owner.generation === generation() && owner.generation.scope.state._tag !== "Closed")
  /** A retained snapshot confers no right to the branch's services, even while an
   * action still holds them or a new match for the same address is on display. */
  const shownOwner = (screen: ScreenData, part: { readonly params: object }) =>
    Option.filter(liveOwner(part), () =>
      (screen._tag === "Ready" && screen.params === part.params) ||
      layoutsOf(screen).some(layout => layout.params === part.params))
  /** The keys a part of the screen reads besides its own: its resources'. */
  const boundKeys = (part: { readonly params: object }): ReadonlyArray<ResourceRead["key"]> =>
    Option.toArray(liveOwner(part)).flatMap(({ resources }) =>
      Array.from(resources.values()).flatMap((read) => Option.match(read.keyError, { onNone: () => [read.key], onSome: () => [] })))
  return { mountOwner, liveOwner, shownOwner, boundKeys }
}

/** The owners of the parts of the screen. */
export class Owners extends Context.Service<Owners, ReturnType<typeof make>>()("adeptus/router/Owners") {}

export const layer = Layer.effect(Owners, Effect.map(Lifetimes, ({ generation }) => make(generation)))
