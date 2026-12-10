/**
 * What a template is written with: elements, regions (a resource's place), text and
 * fragments, as plain values. The template (`Template`) builds them; the describer
 * (`Describe`) reads them.
 */
import { Match, Predicate } from "effect"
import type { Effect } from "effect"
import type { ResourceState } from "../../core/route/Route"
import type { AnyElement, ElementEvents, ElementRef, Following } from "./Description"
import type { InvalidTemplate } from "./errors"

type State = ResourceState<unknown, unknown>

// What a template is written with -------------------------------------------------

/** An attribute's value: `true` writes it empty, `false` leaves it out. */
export type Attr = string | number | boolean

/** `key`, `ref` and `on` belong to the browser renderer. All other entries are HTML
 * attributes. Typed by the element they are written on: its ref is handed that kind of
 * element, and each of its listeners that event's own. */
export interface Attributes<E extends AnyElement = AnyElement> {
  readonly [name: string]: Attr | ElementRef<E> | ElementEvents | undefined
  readonly key?: string | number
  readonly ref?: ElementRef<E>
  readonly on?: ElementEvents
}

/**
 * A node's mark of the services it, or anything under it, uses: what a component
 * declared (`Page.component`), carried up to the page of its route. Types only. A
 * node not marked uses none, and one that uses some never passes for it: a helper
 * that says it returns a `TemplateElement` cannot hide a component's needs.
 */
export interface Needing<out N> {
  readonly "~needs"?: () => N
}

/** What a child needs: a node's mark, nothing for text. */
export type NeedsOf<C> = C extends unknown
  ? "~needs" extends keyof C ? C extends { readonly "~needs"?: () => infer N } ? N : never : never
  : never

export interface TemplateElement<out N = never> extends Needing<N> {
  readonly _tag: "Element"
  readonly tag: string
  /** Of whatever element its tag makes: `el` checked them against it. */
  readonly attrs: Attributes<never>
  readonly children: ReadonlyArray<TemplateNode<unknown>>
}

/** A resource's place: its state drawn now, and drawn again as it arrives. */
export class Region<out N = never> implements Needing<N> {
  readonly _tag = "Region"
  declare readonly "~needs"?: () => N

  constructor(
    readonly attrs: Attributes,
    private readonly source: { readonly name: string; readonly state: State },
    readonly current: () => TemplateNode<unknown>,
    readonly patch: (state: State) => Effect.Effect<TemplateNode<unknown>, InvalidTemplate>,
  ) {
    Object.freeze(this)
  }

  belongsTo(resources: ReadonlySet<object> | undefined): boolean { return resources?.has(this.source) === true }
  get name() { return this.source.name }
  get state() { return this.source.state }
}

export interface Text {
  readonly _tag: "Text"
  readonly text: string
}

/** Children with no element of their own: none at all, to draw nothing. */
export interface Fragment<out N = never> extends Needing<N> {
  readonly _tag: "Fragment"
  readonly children: ReadonlyArray<TemplateNode<unknown>>
}

export type TemplateNode<N = never> = TemplateElement<N> | Region<N> | Text | Fragment<N>

/** What a template takes as a child: a node, or text (a number is its text). */
export type Child<N = never> = TemplateNode<N> | string | number

export const nodeOf = <N = never>(child: Child<N>): TemplateNode<N> =>
  Match.value(child).pipe(
    Match.when(Predicate.isString, (text): TemplateNode<N> => ({ _tag: "Text", text })),
    Match.when(Predicate.isNumber, (value): TemplateNode<N> => ({ _tag: "Text", text: String(value) })),
    Match.orElse((node) => node),
  )


/** A component that follows refs, by the root it drew: what it follows, and its root
 * drawn again with what they hold by then (which says the same of itself). */
export interface LiveNode {
  readonly follows: ReadonlyArray<Following>
  readonly again: () => TemplateElement<unknown>
}
export const liveNodes = new WeakMap<TemplateElement<unknown>, LiveNode>()

/** The resources of each page a template was made for: what its regions may name. */
export const pageResources = new WeakMap<TemplateElement<unknown>, ReadonlySet<object>>()
