import type { Child, TemplateNode } from "@adeptus/core/renderer/template"
import { Predicate } from "effect"
import { slotSchema } from "./callbacks"

/**
 * A prop a part takes from the part of another slot it sits in, when it is left out. The SDK
 * declares it as `{ kind, from: "item" }`, the item's prop of the same name, or
 * `from: "group.id"`, the group's `id`. Its adapters read it from their framework's context.
 */
export interface Inheritance {
  readonly prop: string
  readonly from: string
  readonly as: string
}

/** The props a slot inherits from the enclosing parts of other slots of the same control.
 * One that names a slot of another control, such as a field around a select, is left out. */
export const inheritances = (slots: object | undefined, slot: string): ReadonlyArray<Inheritance> => {
  const props = slotSchema(slots, slot)
  if (!Predicate.isObject(props)) return []
  return Object.entries(props).flatMap(([prop, spec]) => {
    if (!Predicate.hasProperty(spec, "from") || !Predicate.isString(spec.from)) return []
    const [from = "", as = prop] = spec.from.split(".")
    return Predicate.hasProperty(slots, from) ? [{ prop, from, as }] : []
  })
}

/** Whether a part of this slot gives props to the parts inside it. */
export const gives = (slots: object | undefined, slot: string): boolean =>
  Object.keys(slots ?? {}).some(other => inheritances(slots, other).some(({ from }) => from === slot))

export type Props = Readonly<Record<string, unknown>>

/** The author's props, with inherited ones where the author left them out. */
export const withInherited = (given: object | undefined, inherited: Props): Props => {
  const own: Props = { ...given }
  return { ...own, ...Object.fromEntries(Object.entries(inherited).filter(([prop]) => own[prop] === undefined)) }
}

/** What a part that still lacks inherited props carries: the control it belongs to, what it
 * lacks, and how to draw it again with more, or with what it has once nothing will give more. */
export interface Heir {
  readonly owner: object
  readonly needs: ReadonlyArray<Inheritance>
  readonly redraw: (inherited: Props, last: boolean) => TemplateNode<unknown, unknown>
}

const heir = Symbol("adeptus-ui/heir")

const isHeir = (value: unknown): value is Heir =>
  Predicate.hasProperty(value, "owner") && Predicate.hasProperty(value, "needs") && Array.isArray(value.needs) &&
  Predicate.hasProperty(value, "redraw") && Predicate.isFunction(value.redraw)

const heirOf = (node: object): Heir | undefined =>
  Predicate.hasProperty(node, heir) && isHeir(node[heir]) ? node[heir] : undefined

/** The part, marked with what it still lacks. It is a copy, with the same prototype: the
 * empty fragment an absent part draws is shared. */
export const awaiting = <N extends TemplateNode<unknown, unknown>>(node: N, waiting: Heir): N =>
  // An object of the node's prototype that takes every own property of the node is an N.
  Object.assign(Object.create(Object.getPrototypeOf(node)) as N, node, { [heir]: waiting })

/** The node, with every waiting part inside it that `again` draws again replaced. */
const redrawn = (
  node: TemplateNode<unknown, unknown>,
  again: (waiting: Heir) => TemplateNode<unknown, unknown> | undefined,
): TemplateNode<unknown, unknown> => {
  const waiting = heirOf(node)
  const drawn = (waiting && again(waiting)) ?? node
  if (drawn._tag !== "Element" && drawn._tag !== "Fragment") return drawn
  const children = drawn.children.map(child => redrawn(child, again))
  return children.every((child, index) => child === drawn.children[index]) ? drawn : { ...drawn, children }
}

/** A part that gives props, and the props it gives. */
interface Giver {
  readonly owner: object
  readonly slot: string
  readonly props: Props
}

const given = (giver: Giver) => (waiting: Heir) => {
  const taken = waiting.owner === giver.owner
    ? waiting.needs.filter(({ from, as }) => from === giver.slot && giver.props[as] !== undefined)
    : []
  return taken.length === 0
    ? undefined
    : waiting.redraw(Object.fromEntries(taken.map(({ prop, as }) => [prop, giver.props[as]])), false)
}

/**
 * A part's children, where every part of the same control that lacks a prop this part gives
 * is drawn again with it. Children are drawn before their parent, so the parent hands its
 * props down once it is drawn, and the nearest one gives first.
 */
export const passDown = <const C extends ReadonlyArray<Child<unknown, unknown>>>(giver: Giver, children: C): C =>
  // Each child is the same node or the same part drawn again from the same children, so the
  // tuple keeps what every child needs.
  children.map(child => Predicate.isString(child) || Predicate.isNumber(child) ? child : redrawn(child, given(giver))) as unknown as C

const isNode = (value: unknown): value is TemplateNode<unknown, unknown> =>
  Predicate.hasProperty(value, "_tag") && (value._tag === "Element" || value._tag === "Fragment")

/**
 * What a control's `render` draws, with every part of the control still waiting for a prop
 * drawn with what it has: no part around it gives more.
 */
export const settle = <A>(owner: object, drawn: A): A =>
  isNode(drawn)
    // Settling draws each waiting part as it would have been drawn, so the node keeps its type.
    ? redrawn(drawn, waiting => waiting.owner === owner ? waiting.redraw({}, true) : undefined) as A
    : drawn
