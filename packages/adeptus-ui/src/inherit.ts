import type { Child, TemplateNode } from "@adeptus/core/renderer/template"
import { Match, Predicate } from "effect"
import { slotSchema } from "./callbacks"

/**
 * A prop a part takes from a part around it, when it is left out. The SDK declares it as
 * `{ kind, from }`, and its adapters read it from their framework's context.
 *
 * `from: "item"` names a slot of the same control: the prop of the same name on the
 * enclosing `item` part, or with `from: "group.id"` the group's `id`. A `from` that names no
 * slot of the control names another control around it, such as the `field` a select's
 * trigger sits in. A boolean prop is then whether the part sits in that control, inside its
 * root part.
 *
 * Any other kind from another control is a value the adapters make for each part, such as the
 * key that tells a field's errors apart, which no part around it holds. It is left out: a key
 * made from where a part is drawn would move to another error once one before it is drawn or
 * not, so a field with several descriptions or errors names each with its own `value`.
 */
export type Inheritance =
  | { readonly _tag: "Slot"; readonly prop: string; readonly from: string; readonly as: string }
  | { readonly _tag: "Control"; readonly prop: string; readonly control: string }

/** The props a slot inherits from the parts around it. */
export const inheritances = (slots: object | undefined, slot: string): ReadonlyArray<Inheritance> => {
  const props = slotSchema(slots, slot)
  if (!Predicate.isObject(props)) return []
  // The SDK has no `from` for an indicator told by hand which item it is in (`itemKey`). It
  // shows what that item is given, and a radio item names its group.
  if (Predicate.hasProperty(props, "itemKey"))
    return ["checkbox-item", "radio-item"].map((from) => ({ _tag: "Slot", prop: "group", from, as: "group" }))
  return Object.entries(props).flatMap(([prop, spec]): ReadonlyArray<Inheritance> => {
    if (!Predicate.hasProperty(spec, "from") || !Predicate.isString(spec.from)) return []
    const [from = "", as = prop] = spec.from.split(".")
    if (Predicate.hasProperty(slots, from)) return [{ _tag: "Slot", prop, from, as }]
    return Predicate.hasProperty(spec, "kind") && spec.kind === "boolean"
      ? [{ _tag: "Control", prop, control: from }]
      : []
  })
}

/** Whether a part of this slot gives props to the parts inside it: a slot of the same control
 * inherits from it, or it is the root part, which stands for the control to other controls. */
export const gives = (slots: object | undefined, slot: string): boolean =>
  slot === "root" ||
  Object.keys(slots ?? {}).some((other) =>
    inheritances(slots, other).some((need) => need._tag === "Slot" && need.from === slot),
  )

export type Props = Readonly<Record<string, unknown>>

/** The props of the parts of one control around a part, by slot. */
export type Around = Readonly<Record<string, Props>>

/** The author's props, with inherited ones where the author left them out. */
export const withInherited = (given: object | undefined, inherited: Props): Props => {
  const own: Props = { ...given }
  return { ...own, ...Object.fromEntries(Object.entries(inherited).filter(([prop]) => own[prop] === undefined)) }
}

/** What a part that still lacks inherited props carries: the control it belongs to, what it
 * lacks, and how to draw it again with more and with the parts now known around it, or with what
 * it has once its control will give no more. */
export interface Heir {
  readonly owner: object
  readonly needs: ReadonlyArray<Inheritance>
  readonly redraw: (inherited: Props, around: Around, last: boolean) => TemplateNode<unknown, unknown>
}

const heir = Symbol("adeptus-ui/heir")

const isHeir = (value: unknown): value is Heir =>
  Predicate.hasProperty(value, "owner") &&
  Predicate.hasProperty(value, "needs") &&
  Array.isArray(value.needs) &&
  Predicate.hasProperty(value, "redraw") &&
  Predicate.isFunction(value.redraw)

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
  const children = drawn.children.map((child) => redrawn(child, again))
  return children.every((child, index) => child === drawn.children[index]) ? drawn : { ...drawn, children }
}

/** A part that gives props: its control, by identity and by the SDK's name for it, its slot,
 * the props it gives and the parts around what is inside it, itself included. */
interface Giver {
  readonly owner: object
  readonly control: string
  readonly slot: string
  readonly props: Props
  readonly around: Around
}

type Taken = ReadonlyArray<readonly [prop: string, value: unknown]>

const taken =
  (giver: Giver, waiting: Heir) =>
  (need: Inheritance): Taken =>
    Match.valueTags(need, {
      Slot: ({ prop, from, as }): Taken =>
        waiting.owner === giver.owner && from === giver.slot && giver.props[as] !== undefined
          ? [[prop, giver.props[as]]]
          : [],
      Control: ({ prop, control }): Taken =>
        waiting.owner !== giver.owner && control === giver.control && giver.slot === "root" ? [[prop, true]] : [],
    })

const given = (giver: Giver) => (waiting: Heir) => {
  const props = waiting.needs.flatMap(taken(giver, waiting))
  const own = waiting.owner === giver.owner
  // A part it waits for may give it no prop, and still says what is around it.
  const inside = own && waiting.needs.some((need) => need._tag === "Slot" && need.from === giver.slot)
  return props.length === 0 && !inside
    ? undefined
    : waiting.redraw(Object.fromEntries(props), own ? giver.around : {}, false)
}

/**
 * A part's children, where every part that lacks a prop this part gives is drawn again with
 * it. Children are drawn before their parent, so the parent hands its props down once it is
 * drawn, and the nearest one gives first.
 */
export const passDown = <const C extends ReadonlyArray<Child<unknown, unknown>>>(giver: Giver, children: C): C =>
  // Each child is the same node or the same part drawn again from the same children, so the
  // tuple keeps what every child needs.
  children.map((child) =>
    Predicate.isString(child) || Predicate.isNumber(child) ? child : redrawn(child, given(giver)),
  ) as unknown as C

const isNode = (value: unknown): value is TemplateNode<unknown, unknown> =>
  Predicate.hasProperty(value, "_tag") && (value._tag === "Element" || value._tag === "Fragment")

/**
 * What a control's `render` draws, with every part of the control still waiting for a prop
 * of its own control drawn with what it has: no part around it gives more. A part keeps
 * waiting for what another control around the whole draw gives. A draw may return several
 * nodes in an array.
 */
export const settle = <A>(owner: object, drawn: A): A => {
  // Each node of the array keeps its type, as below.
  if (Array.isArray(drawn)) return drawn.map((node: unknown) => settle(owner, node)) as A
  return isNode(drawn)
    ? // Settling draws each waiting part as it would have been drawn, so the node keeps its type.
      (redrawn(drawn, (waiting) =>
        waiting.owner === owner && waiting.needs.some((need) => need._tag === "Slot")
          ? waiting.redraw({}, {}, true)
          : undefined,
      ) as A)
    : drawn
}
