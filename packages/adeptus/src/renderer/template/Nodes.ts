/**
 * A template holds elements, deferred components, regions, text and fragments
 * as plain values. The template (`Template`) builds them and the describer
 * (`Describe`) reads them.
 */
import { Match, Predicate } from "effect"
import type { Effect } from "effect"
import type { ResourceState } from "../../core/route/Route"
import type { AnyElement, RefTarget, ElementEvents, ElementRef, Following } from "./Description"
import type { ComponentRoot, Owner } from "./Identity"
import type { InvalidTemplate } from "./errors"
import type { InspectedNode } from "./Inspect"

type State = ResourceState<unknown, unknown>

// What a template is written with -------------------------------------------------

/** An attribute's value: `true` writes it empty, `false` leaves it out. */
export type Attr = string | number | boolean

/** `key`, `ref` and `on` belong to the browser renderer. All other entries are HTML
 * attributes. Typed by the element they are written on: its ref is handed that kind of
 * element, and each of its listeners that event's own.
 *
 * @since 0.1.0
 * @category Components
 */
export interface Attributes<E extends RefTarget = AnyElement, C = never> {
  readonly [name: string]: Attr | ElementRef<E, C> | ElementEvents<E> | undefined
  readonly key?: string | number | undefined
  readonly ref?: ElementRef<E, C> | undefined
  readonly on?: ElementEvents<E> | undefined
}

/**
 * A node's mark of the services it, or anything under it, uses: what a component
 * declared (`Page.component`, needed on client and server) and what browser-only refs
 * (`Page.ref`, needed on client only) require, carried up to the page of its route.
 */
export interface Needing<out N, out C = never> {
  readonly "~needs"?: () => N
  readonly "~clientNeeds"?: () => C
}

/** What a child needs on both client and server: a node's mark, nothing for text.
 *
 * @since 0.1.0
 * @category Components
 */
export type NeedsOf<C> = C extends unknown
  ? "~needs" extends keyof C
    ? C extends { readonly "~needs"?: () => infer N }
      ? N
      : never
    : never
  : never

/** What a child or ref needs on the client only: browser-only services from `Page.ref`.
 *
 * @since 0.1.0
 * @category Components
 */
export type ClientNeedsOf<C> = C extends unknown
  ? "~clientNeeds" extends keyof C
    ? C extends { readonly "~clientNeeds"?: () => infer CN }
      ? CN
      : never
    : never
  : never

/** An element of a template (`ui.el`, `ui.svg`): its tag, attributes and children,
 * marked with what its subtree's components (`N`) and refs (`C`) use.
 *
 * @since 0.1.0
 * @category Components
 */
export interface TemplateElement<out N = never, out C = never> extends Needing<N, C>, ComponentRoot {
  readonly _tag: "Element"
  readonly tag: string
  /** XML namespace for SVG elements (`ui.svg`); omitted for HTML elements (`ui.el`). */
  readonly ns?: "svg" | undefined
  /** Of whatever element its tag makes: `el`/`svg` checked them against it. */
  readonly attrs: Attributes<never, unknown>
  readonly children: ReadonlyArray<TemplateNode<unknown, unknown>>
  /** What an inspector reads of it: only while one inspects. */
  readonly inspected?: InspectedNode | undefined
  /** Only on the root a component that follows refs drew: what it follows, and its
   * root drawn again with what they hold by then. */
  readonly live?: LiveNode | undefined
  /** Only on a page's root: the resources its regions may name. */
  readonly resources?: ReadonlySet<object> | undefined
}

/** A resource's place: its state drawn now, and drawn again as it arrives. */
export class Region<out N = never, out C = never> implements Needing<N, C> {
  readonly _tag = "Region"
  declare readonly "~needs"?: () => N
  declare readonly "~clientNeeds"?: () => C

  constructor(
    readonly attrs: Attributes<AnyElement, unknown>,
    private readonly source: { readonly name: string; readonly state: State },
    readonly current: () => TemplateNode<unknown, unknown>,
    readonly patch: (state: State) => Effect.Effect<TemplateNode<unknown, unknown>, InvalidTemplate>,
    /** Made by a component that follows refs, which cannot hold one: it is refused
     * there (`RegionInComponent`). A page's region projected into it is not. */
    readonly ofComponent: boolean,
  ) {
    Object.freeze(this)
  }

  /** The same region, as a component that follows refs made it. */
  madeByComponent(): Region<N, C> {
    return new Region(this.attrs, this.source, this.current, this.patch, true)
  }

  belongsTo(resources: ReadonlySet<object> | undefined): boolean {
    return resources?.has(this.source) === true
  }
  get name() {
    return this.source.name
  }
  get state() {
    return this.source.state
  }
}

export interface Text {
  readonly _tag: "Text"
  readonly text: string
}

/** Children with no element of their own: none at all, to draw nothing. */
export interface Fragment<out N = never, out C = never> extends Needing<N, C> {
  readonly _tag: "Fragment"
  readonly children: ReadonlyArray<TemplateNode<unknown, unknown>>
}

/** A local model is resolved only once the caller's position is known. This
 * node is consumed before HTML/DOM description and never adds a wrapper. */
export interface Component<out N = never, out C = never> extends Needing<N, C> {
  readonly _tag: "Component"
  readonly definition: object
  readonly key?: string | number | undefined
  readonly draw: (token: Owner) => TemplateElement<N, C>
  /** What an inspector reads of it: only while one inspects. */
  readonly inspected?: InspectedNode | undefined
  /** Only on a page's root: the resources its regions may name. */
  readonly resources?: ReadonlySet<object> | undefined
}

/** What a template view or a component draws: one element, or a component.
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplateRoot<N = never, C = never> = TemplateElement<N, C> | Component<N, C>
/** Any node of a template: an element, a component, a resource's region, text, or a
 * fragment of children with no element of their own.
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplateNode<N = never, C = never> = TemplateRoot<N, C> | Region<N, C> | Text | Fragment<N, C>

/** What a template takes as a child: a node, or text (a number is its text).
 *
 * @since 0.1.0
 * @category Components
 */
export type Child<N = never, C = never> = TemplateNode<N, C> | string | number

export const nodeOf = <N = never, C = never>(child: Child<N, C>): TemplateNode<N, C> =>
  Match.value(child).pipe(
    Match.when(Predicate.isString, (text): TemplateNode<N, C> => ({ _tag: "Text", text })),
    Match.when(Predicate.isNumber, (value): TemplateNode<N, C> => ({ _tag: "Text", text: String(value) })),
    Match.orElse((node) => node),
  )

/** A component that follows refs, by the root it drew: what it follows, and its root
 * drawn again with what they hold by then (which says the same of itself). */
export interface LiveNode {
  readonly follows: ReadonlyArray<Following>
  readonly again: () => TemplateRoot<unknown, unknown>
}
