import { Context, Effect, Layer, Option } from "effect"
import { Lifetimes } from "./Generations"
import type { Generation } from "./Generations"
import type { ResourceRead } from "../resources/ResourceReads"
import type { Found } from "../screen/State"

// Which match each part of the screen was mounted for, and what its resources read.

/** A match on display (or about to be): what its resources are bound to, by name. */
export interface Owner {
  readonly found: Found
  readonly generation: Generation
  readonly resources: Map<string, ResourceRead>
}

/** The owners of the parts of the screen, by their params, as the current generation mounted them. */
export const make = (generation: () => Generation) => {
  const mounted = new WeakMap<object, Owner>()
  /** The match a part of the screen was mounted for, if this session mounted it. */
  const liveOwner = (part: { readonly params: object }): Option.Option<Owner> =>
    Option.filter(Option.fromUndefinedOr(mounted.get(part.params)), (owner) => owner.generation === generation())
  /** The keys a part of the screen reads besides its own: its resources'. */
  const boundKeys = (part: { readonly params: object }): ReadonlyArray<ResourceRead["key"]> =>
    Array.from(mounted.get(part.params)?.resources.values() ?? []).flatMap((read) => Option.match(read.keyError, { onNone: () => [read.key], onSome: () => [] }))
  return { mounted, liveOwner, boundKeys }
}

/** The owners of the parts of the screen. */
export class Owners extends Context.Service<Owners, ReturnType<typeof make>>()("adeptus/router/Owners") {}

export const layer = Layer.effect(Owners, Effect.map(Lifetimes, ({ generation }) => make(generation)))
