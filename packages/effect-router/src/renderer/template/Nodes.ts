/**
 * What a template is written with: elements, regions (a resource's place), text and
 * fragments, as plain values. The template (`Template`) builds them; the describer
 * (`Describe`) reads them.
 */
import { Match, Predicate } from "effect"
import type { Effect } from "effect"
import type { ResourceState } from "../../core/route/Route"
import type { Events, Ref } from "./Description"
import type { InvalidTemplate } from "./errors"

type State = ResourceState<unknown, unknown>

// What a template is written with -------------------------------------------------

/** An attribute's value: `true` writes it empty, `false` leaves it out. */
export type Attr = string | number | boolean

/** `key`, `ref` and `on` belong to the browser renderer. All other entries are HTML attributes. */
export interface Attributes {
  readonly [name: string]: Attr | Ref | Events | undefined
  readonly key?: string | number
  readonly ref?: Ref
  readonly on?: Events
}

export interface TemplateElement {
  readonly _tag: "Element"
  readonly tag: string
  readonly attrs: Attributes
  readonly children: ReadonlyArray<TemplateNode>
}

/** A resource's place: its state drawn now, and drawn again as it arrives. */
export class Region {
  readonly _tag = "Region"

  constructor(
    readonly attrs: Attributes,
    private readonly source: { readonly name: string; readonly state: State },
    readonly current: () => TemplateNode,
    readonly patch: (state: State) => Effect.Effect<TemplateNode, InvalidTemplate>,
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
export interface Fragment {
  readonly _tag: "Fragment"
  readonly children: ReadonlyArray<TemplateNode>
}

export type TemplateNode = TemplateElement | Region | Text | Fragment

/** What a template takes as a child: a node, or text (a number is its text). */
export type Child = TemplateNode | string | number

export const nodeOf = (child: Child): TemplateNode =>
  Match.value(child).pipe(
    Match.when(Predicate.isString, (text): TemplateNode => ({ _tag: "Text", text })),
    Match.when(Predicate.isNumber, (value): TemplateNode => ({ _tag: "Text", text: String(value) })),
    Match.orElse((node) => node),
  )


/** The resources of each page a template was made for: what its regions may name. */
export const pageResources = new WeakMap<TemplateElement, ReadonlySet<object>>()
