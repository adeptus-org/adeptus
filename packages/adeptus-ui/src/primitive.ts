import type { Attrs, Part, Primitive, PropsOf, SlotName, StateOf, TypesOf } from "@ui-sdk/core"
import type { Feature } from "@ui-sdk/core/renderer"
import {
  attrs as partAttrs,
  commit as commitPart,
  directNames,
  handlers as partHandlers,
  partState,
  present as isPresent,
  ref as coreRef,
  takeOwnId,
  yieldToAuthor,
} from "@ui-sdk/core/renderer"
import { Effect, Fiber, Option, Predicate } from "effect"
import type {
  Attributes,
  Child,
  ClientNeedsOf,
  NeedsOf,
  RefBinding,
  TemplateElement,
  TemplateNode,
} from "@adeptus/core/renderer/template"
import { redrawOf } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { slotSchema } from "./callbacks"
import { activation, drawn, handoff, type PrimitiveParts, runs, waits } from "./handle"
import {
  type Around,
  awaiting,
  gives,
  type Heir,
  type Inheritance,
  inheritances,
  passDown,
  type Props,
  withInherited,
} from "./inherit"
export { localPrimitive, makePrimitive, type LocalPrimitive, type PrimitiveHandle, type PrimitiveInit } from "./handle"

type Attr = string | number | boolean
type ElementEvents<E extends HTMLElement = HTMLElement> = NonNullable<Attributes<E>["on"]>

/** Module-level `Page.ref` binding a primitive `Part` to its mounted DOM element. */
type Activation = PrimitiveParts<Primitive>[typeof activation]
const bindPartRef = Page.ref<HTMLElement, { readonly part: Part; readonly active: Activation }>()(
  Effect.fnUntraced(function* (element, { part, active }) {
    if (Option.isSome(active)) yield* active.value
    // A part is one element. Two on the page at once share its state and focus,
    // as repeated parts do when nothing, such as an id or a value, tells them apart.
    if (part.el !== undefined && part.el !== element && part.el.isConnected) {
      yield* Effect.logWarning(
        `The part "${part.slot}" is drawn on two elements at once, so they act as one. ` +
          `Give each its own slotProps, such as a distinct id.`,
      )
    }
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const attach = coreRef(part, { by: "framework", attaches: "all" })
        attach(element)
        return attach
      }),
      (attach) => Effect.sync(() => attach(null)),
    )
  }),
)

// The renderer compares definition by identity and captures field-by-field.
// Preserve the author's captures and keep the combined definition stable until
// either the SDK part or the author definition changes.
const bindings = new WeakMap<Part, WeakMap<object, object>>()

const partRef = <E extends HTMLElement, CN>(
  part: Part,
  active: Activation,
  author: RefBinding<E, CN> | undefined,
  commit: ((element: E) => void) | undefined,
): RefBinding<E, CN> => {
  const sdk = bindPartRef({ part, active })
  return Option.match(Option.fromUndefinedOr(author), {
    onNone: () =>
      Option.match(Option.fromUndefinedOr(commit), {
        onNone: () => sdk,
        onSome: (publish) => ({ ...sdk, commit: publish }),
      }),
    onSome: (bound) => {
      const byAuthor = bindings.get(part) ?? new WeakMap<object, object>()
      const definition = byAuthor.get(bound.definition) ?? {}
      bindings.set(part, byAuthor)
      byAuthor.set(bound.definition, definition)
      return {
        _tag: "RefBinding",
        definition,
        capture: bound.capture,
        commit: (element) => {
          commit?.(element)
          bound.commit?.(element)
        },
        run: (element, tools, signal) =>
          Effect.andThen(sdk.run(element, tools, signal), () => bound.run(element, tools, signal)),
      }
    },
  })
}

const combineStyle = (coreStyle: string | undefined, userStyle: unknown): string | undefined => {
  const user = typeof userStyle === "string" ? userStyle.trim() : undefined
  if (!coreStyle) return user
  if (!user) return coreStyle
  const sep = coreStyle.endsWith(";") ? " " : "; "
  return `${coreStyle}${sep}${user}`
}

const combineClass = (coreClass: string | undefined, userClass: unknown): string | undefined => {
  const user = typeof userClass === "string" ? userClass.trim() : undefined
  if (!coreClass) return user
  if (!user) return coreClass
  return `${coreClass} ${user}`
}

/**
 * An author's Effect comes before the control's handler, as a plain function does. It starts
 * at once, within the event, so what it prevents before it first waits is known by then. The
 * control hears its event even if that Effect fails or ends the view.
 */
const beforeControl = (author: Effect.Effect<unknown>, control: () => void): Effect.Effect<unknown> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const running = yield* Effect.forkChild(restore(author), { startImmediately: true })
      control()
      return yield* restore(Fiber.join(running))
    }),
  )

const mergeHandlers = <E extends HTMLElement>(
  core: ReturnType<typeof partHandlers>,
  userOn: ElementEvents<E> | undefined,
): ElementEvents<E> => {
  const merged: Record<string, (event: Event) => void | Effect.Effect<unknown>> = {}
  if (userOn) {
    for (const [type, handler] of Object.entries(userOn)) {
      // Dispatch preserves the same event name as the narrower DOM listener.
      if (handler) merged[type] = handler as (event: Event) => void | Effect.Effect<unknown>
    }
  }
  for (const [type, coreHandler] of Object.entries(core)) {
    if (!coreHandler) continue
    const userHandler = merged[type]
    if (!userHandler) {
      merged[type] = (event) => {
        coreHandler(event)
      }
    } else {
      merged[type] = (event) => {
        const control = () => {
          if (!event.defaultPrevented) coreHandler(event)
        }
        const result = userHandler(event)
        if (Effect.isEffect(result)) return beforeControl(result, control)
        control()
      }
    }
  }
  return merged
}

/**
 * An author's `aria-label` names a part over a label the control makes, as in the SDK, which
 * knows the ids it made by a prefix that this package's fixed ids do not have. The SDK writes
 * `aria-labelledby` straight on some parts once their label mounts, unless one is there: those
 * refer to themselves, which reads their own `aria-label`.
 */
const namedByAuthor = (id: string, part: Part, core: Attrs, user: Attributes<never, unknown>): Attrs => {
  const reference = core["aria-labelledby"]
  const label = user["aria-label"]
  const made = typeof reference === "string" && reference.split(/\s+/).every((one) => one.startsWith(`${id}-`))
  if (!made || typeof label !== "string" || label.trim() === "") return core
  const own = typeof user.id === "string" ? user.id : core.id
  return { ...core, "aria-labelledby": directNames(part)?.includes("aria-labelledby") ? own : undefined }
}

const mergeAttributes = <E extends HTMLElement, CN>(
  { id, part, props, commit, active }: ReturnType<typeof resolve>,
  userAttrs: Attributes<E, CN> = {},
  state: unknown = part.store.get(),
): Attributes<E, CN> => {
  takeOwnId(part, typeof userAttrs.id === "string" ? userAttrs.id : undefined)

  const rawCore: Attrs = yieldToAuthor(
    namedByAuthor(id, part, partAttrs(part, props, state), userAttrs),
    (name) => userAttrs[name] !== undefined,
    (name) => userAttrs[name],
  )
  // HTML has only one checked attribute. Submit the preview before hydration,
  // then separate the live value from the SDK's native reset default on commit.
  const radio = rawCore.type === "radio" && userAttrs.checked === undefined
  const selected = () => part.store.get().value === part.key
  return {
    ...rawCore,
    ...(radio ? { checked: selected() } : {}),
    ...userAttrs,
    style: combineStyle(rawCore.style, userAttrs.style),
    class: combineClass(rawCore.class, userAttrs.class),
    // A switch its author makes a submit button sends its form. The SDK's press would cancel
    // the click to toggle, so the click and its keys stay the browser's, and the switch shows
    // the `checked` its owner gives once the form's action answers.
    // A read-only one keeps the SDK's press, which cancels the click and changes nothing.
    on: mergeHandlers(
      rawCore.role === "switch" && userAttrs.type === "submit" && rawCore["aria-readonly"] === undefined
        ? {}
        : partHandlers(part),
      userAttrs.on,
    ),
    ref: partRef(
      part,
      active,
      userAttrs.ref,
      radio
        ? (element) => {
            commit?.()
            if (element instanceof HTMLInputElement) {
              element.checked = selected()
              element.defaultChecked = rawCore.checked !== undefined
            }
          }
        : commit,
    ),
  }
}

type SlotArgs<P extends Primitive, S extends SlotName<P>> =
  {} extends PropsOf<P, S> ? [slotProps?: PropsOf<P, S>] : [slotProps: PropsOf<P, S>]

type SlotPart<P extends Primitive, S extends SlotName<P>> = Part<TypesOf<P>["state"], TypesOf<P>["api"], PropsOf<P, S>>

/**
 * How a slot is drawn, worked out once for each slot of a control: its props schema, which
 * names the callbacks among its props, the SDK feature that adds it, if any, the props it
 * takes from the parts around it and whether it gives props to the parts inside it.
 */
interface SlotPlan {
  readonly schema: unknown
  readonly feature: Feature | undefined
  readonly inherits: ReadonlyArray<Inheritance>
  readonly gives: boolean
}

const planOf = (slots: object | undefined, slot: string, feature: Feature | undefined): SlotPlan => ({
  schema: slotSchema(slots, slot),
  feature,
  inherits: inheritances(slots, slot),
  gives: gives(slots, slot),
})

/**
 * The SDK files a part under its `id`, or else its `value`. A slot it finds by `name`, such as
 * a menu's radio group, takes that name as its id, as in the SDK's adapters. Two radio groups
 * of a menu may have items of the same value, so an item's id says its group too, and so does
 * the `itemKey` by which its indicator finds it. An indicator is told apart by its item.
 */
const identified = <P extends object>(schema: unknown, props: P): P => {
  const read = (prop: string): unknown => Reflect.get(props, prop)
  const inGroup = (key: unknown) => [read("group"), key].join(":")
  if (Predicate.hasProperty(schema, "name") && schema.name === "id") return { ...props, id: read("name") ?? read("id") }
  if (Predicate.hasProperty(schema, "itemKey")) {
    const radio = read("item") === "radio-item" && read("group") !== undefined
    const itemKey = radio ? inGroup(read("itemKey")) : read("itemKey")
    return { ...props, itemKey, id: read("id") ?? [read("item"), itemKey].join(":") }
  }
  const grouped =
    Predicate.hasProperty(schema, "group") &&
    Predicate.hasProperty(schema.group, "from") &&
    schema.group.from === "radio-group.name"
  return grouped && read("group") !== undefined ? { ...props, id: inGroup(read("id") ?? read("value")) } : props
}

const resolve = (handle: PrimitiveParts<Primitive>, slot: string, schema: unknown, slotProps: unknown) => {
  const publish = handle[handoff]
  const props = handle[runs](schema, identified(schema, slotProps ?? {}))
  const part = handle.instance.part(slot, props, publish !== undefined)
  const commit =
    publish &&
    (() => {
      commitPart(part, props)
      publish()
    })
  const active = handle[activation]
  return { id: handle.instance.id, part, props, present: isPresent(part, props), commit, active }
}

// Drawing a part, unlike reading it, tells the control it was drawn again.
const drawPart = (
  ui: Page.TemplateUI,
  handle: PrimitiveParts<Primitive>,
  slot: string,
  schema: unknown,
  slotProps: unknown,
) => {
  handle[drawn](ui[redrawOf])
  return resolve(handle, slot, schema, slotProps)
}

type Pass = <const C extends Children>(children: C) => C

const holdsId = (children: Children, id: string): boolean =>
  children.some(
    (child) =>
      !Predicate.isString(child) &&
      !Predicate.isNumber(child) &&
      ((child._tag === "Element" && child.attrs.id === id) ||
        ((child._tag === "Element" || child._tag === "Fragment") && holdsId(child.children, id))),
  )

/**
 * The state that draws a group with the label among its children. The SDK names a group once
 * its label mounts, which the server never does and a `local` control is not drawn again for.
 * The SDK makes the label's id from the control and the group, so finding that id finds this
 * group's own label. An author's `aria-label` names the group instead of any label.
 */
const labelledState = (
  { part, props }: ReturnType<typeof resolve>,
  ariaLabel: unknown,
  children: Children,
): unknown => {
  const state = part.store.get()
  if (typeof ariaLabel === "string" && ariaLabel.trim() !== "") return { ...state, groupLabels: [] }
  // A radio group is known by its name, any other group by the id that is its key.
  const group = part.slot === "radio-group" ? Reflect.get(props, "name") : part.key
  const labelled = { ...state, groupLabels: [...state.groupLabels, group] }
  const label = partAttrs(part, props, labelled)["aria-labelledby"]
  return typeof label === "string" && holdsId(children, label) ? labelled : state
}

/** The slots the SDK names by the `group-label` inside them, in the controls that have one. */
const isLabelledGroup = (part: Part): boolean =>
  (part.slot === "group" || part.slot === "radio-group") && Array.isArray(part.store.get().groupLabels)

/** A part's element. A group reads its label from its children, once they have its props. */
const drawElement = <T extends HtmlTag, CN, const C extends Children>(
  ui: Page.TemplateUI,
  tag: T,
  slotPart: ReturnType<typeof resolve>,
  attrs: Attributes<HTMLElementTagNameMap[T], CN> | undefined,
  pass: Pass,
  children: C,
) => {
  if (!isLabelledGroup(slotPart.part)) return ui.el(tag, mergeAttributes(slotPart, attrs), ...pass(children))
  const inside = pass(children)
  return ui.el(tag, mergeAttributes(slotPart, attrs, labelledState(slotPart, attrs?.["aria-label"], inside)), ...inside)
}

interface SlotDrawing<R> {
  /** The part's element, from the resolved part, with its props handed to its children. */
  readonly draw: (slotPart: ReturnType<typeof resolve>, pass: Pass) => R
  /** What stands in for the part while it waits for a prop the part around it gives. */
  readonly pending: () => R
}

/**
 * Draws a part and hands its props down to the parts inside it that inherit them, such as an
 * accordion item's `value` to its trigger. Children are drawn before the part they sit in, so
 * a part that lacks an inherited prop is marked, and the part around it draws it again with
 * the prop. Inside `render`, a part that lacks a prop of its own control waits unresolved,
 * since a part resolved without the prop would keep those first props until it mounts, and
 * `render` draws whatever still waits once its draw returns. `last` draws it with what its
 * own control gives. A prop another control gives, such as whether a select sits in a field,
 * names nothing, so the part is drawn without it and drawn again if that control is around.
 * A part of a slot an SDK feature adds registers the feature first.
 *
 * What a part shows can depend on more than the props it inherits: a menu's radio item is
 * checked by its group's `value`. The SDK knows a part's props once it mounts, so `around`
 * lends it those of the parts around this one, by slot, while this one is drawn. A part
 * given its inherited props by hand is drawn at once, and again with the parts around it.
 */
const drawSlot = <R extends TemplateNode<unknown, unknown>>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<Primitive>,
  slot: string,
  plan: SlotPlan,
  given: object | undefined,
  inherited: Props,
  around: Around,
  last: boolean,
  drawing: SlotDrawing<R>,
): R => {
  if (plan.feature !== undefined) handle.instance.use(plan.feature)
  const props = withInherited(given, inherited)
  const owner = handle.instance
  const lacks = (need: Inheritance) => props[need.prop] === undefined
  const needs = plan.inherits.filter((need) =>
    need._tag === "Slot" ? !last && (lacks(need) || around[need.from] === undefined) : lacks(need),
  )
  const waiting: Heir = {
    owner,
    needs,
    redraw: (more, outer, settles) =>
      drawSlot(
        ui,
        handle,
        slot,
        plan,
        given,
        { ...inherited, ...more },
        { ...outer, ...around },
        last || settles,
        drawing,
      ),
  }
  if (needs.some((need) => need._tag === "Slot" && lacks(need)) && handle[waits]())
    return awaiting(drawing.pending(), waiting)
  const lent = plan.gives ? { ...around, [slot]: identified(plan.schema, props) } : around
  const giver = { owner, control: handle.primitive.name, slot, props, around: lent }
  const pass: Pass = plan.gives ? (children) => passDown(giver, children) : (children) => children
  const node = owner.view(owner.get(), () => drawing.draw(drawPart(ui, handle, slot, plan.schema, props), pass), lent)
  return needs.length === 0 ? node : awaiting(node, waiting)
}

/**
 * Resolves a slot `Part` and checks presence.
 *
 * For a slot an optional SDK feature adds, call `handle.instance.use(feature)` before resolving
 * it, as the parts `createParts` makes with a slot spec's `feature` do.
 *
 * @since 0.1.0
 * @category Parts
 */
export const resolvePart = <P extends Primitive, S extends SlotName<P>>(
  handle: PrimitiveParts<P>,
  slot: S,
  ...args: SlotArgs<P, NoInfer<S>>
): { readonly part: SlotPart<P, S>; readonly present: boolean } =>
  resolve(handle, slot, slotSchema(handle.primitive.slots, slot), args[0])

/**
 * Reads the state that the primitive declares for this slot, such as the weeks of a calendar's
 * `grid`.
 *
 * Reading a part does not draw it.
 *
 * @since 0.1.0
 * @category Parts
 */
export const readPartState = <P extends Primitive, S extends SlotName<P>>(
  handle: PrimitiveParts<P>,
  slot: S,
  ...args: SlotArgs<P, NoInfer<S>>
): StateOf<P, S> => {
  const { part, props } = resolve(handle, slot, slotSchema(handle.primitive.slots, slot), args[0])
  return partState(part, props)
}

type Children = ReadonlyArray<Child<unknown, unknown>>
type PartConfig<P extends Primitive, S extends SlotName<P>, T extends HtmlTag, CN> = {
  readonly tag: T
} & PartCallOptions<T, PropsOf<P, S>, CN>

/**
 * Renders a primitive slot as a `TemplateElement` of the given tag, with the part's
 * attributes, handlers and ref merged into the author's `attrs`.
 *
 * @since 0.1.0
 * @category Parts
 */
export const partEl = <
  P extends Primitive,
  S extends SlotName<P>,
  T extends HtmlTag,
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<P>,
  slot: S,
  config: PartConfig<P, NoInfer<S>, T, CN>,
  ...children: C
): TemplateElement<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>> => {
  return drawSlot(ui, handle, slot, planOf(handle.primitive.slots, slot, undefined), config.slotProps, {}, {}, false, {
    draw: (slotPart, pass) => drawElement(ui, config.tag, slotPart, config.attrs, pass, children),
    pending: () => ui.el(config.tag, {}),
  })
}

// A link part is an anchor only while the primitive gives it an href.
const drawLinked = (
  ui: Page.TemplateUI,
  slotPart: ReturnType<typeof resolve>,
  tags: { readonly linked: HtmlTag; readonly unlinked: HtmlTag },
  attrs: Attributes<HTMLElement, unknown> | undefined,
  children: Children,
) => {
  const merged = mergeAttributes(slotPart, attrs)
  return ui.el(merged.href === undefined ? tags.unlinked : tags.linked, merged, ...children)
}

/**
 * Renders a primitive slot only when `present(part)` is true, such as a dialog's content while
 * it is open.
 *
 * @since 0.1.0
 * @category Parts
 */
export const whenPart = <
  P extends Primitive,
  S extends SlotName<P>,
  T extends HtmlTag,
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<P>,
  slot: S,
  config: PartConfig<P, NoInfer<S>, T, CN>,
  ...children: C
): TemplateNode<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>> => {
  return drawSlot(ui, handle, slot, planOf(handle.primitive.slots, slot, undefined), config.slotProps, {}, {}, false, {
    draw: (slotPart, pass) =>
      ui.when(slotPart.present, () => drawElement(ui, config.tag, slotPart, config.attrs, pass, children)),
    pending: () => ui.when(false, () => ui.el(config.tag, {})),
  })
}

// `createParts` factory --------------------------------------------------------------

/**
 * The name of an HTML element, such as `"button"`.
 *
 * @since 0.1.0
 * @category Parts
 */
export type HtmlTag = keyof HTMLElementTagNameMap

/**
 * How `createParts` draws a slot: a tag, or a tag with options.
 *
 * `optional` draws the part only while the primitive says it is present, `defaultAttrs` are
 * attributes the author's `attrs` override, `as` lists other elements a call may choose, and
 * `unlinked` is drawn instead of `tag` while the part has no `href`. `feature` is the feature
 * from `@ui-sdk/core/renderer` that adds the slot, such as `toastProgress` for a toast's
 * `progress`: the part registers it with the control before it is drawn, as the SDK's
 * adapters do, and takes the props it declares from the parts around it.
 *
 * @since 0.1.0
 * @category Parts
 */
export type SlotSpec =
  | HtmlTag
  | {
      readonly tag: HtmlTag
      /** Drawn instead of `tag` while the primitive gives the part no `href`. */
      readonly unlinked?: HtmlTag
      /** Other elements the part means the same as, which a call can choose with `as`. */
      readonly as?: ReadonlyArray<HtmlTag>
      readonly optional?: boolean
      readonly defaultAttrs?: Record<string, Attr>
      /** The SDK feature that adds the slot, which the part registers before it is drawn. */
      readonly feature?: Feature
    }

const headingLevels = ["h1", "h2", "h3", "h4", "h5", "h6"] as const

/**
 * A heading part drawn at `tag` unless a call picks another level with `as`.
 *
 * @since 0.2.0
 * @category Parts
 */
export const heading = <T extends (typeof headingLevels)[number]>(tag: T) => ({ tag, as: headingLevels })

type SlotTagOf<S extends SlotSpec> = S extends HtmlTag
  ? S
  : S extends { readonly tag: infer T extends HtmlTag; readonly unlinked: infer U extends HtmlTag }
    ? T | U
    : S extends { readonly tag: infer T extends HtmlTag }
      ? T
      : never
type AlternateTagOf<S extends SlotSpec> = S extends { readonly as: ReadonlyArray<infer A extends HtmlTag> } ? A : never
type IsOptionalSlot<S extends SlotSpec> = S extends { readonly optional: true } ? true : false

type PascalCase<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Capitalize<Head>}${PascalCase<Tail>}`
  : Capitalize<S>

/**
 * The options of a part call: the element's `attrs` and the slot's `slotProps`, which are
 * required when the slot has a required prop.
 *
 * @since 0.1.0
 * @category Parts
 */
export type PartCallOptions<T extends HtmlTag, Props = Record<string, unknown>, CN = never> = {
  readonly attrs?: Attributes<HTMLElementTagNameMap[T], CN> | undefined
} & ({} extends Props ? { readonly slotProps?: Props | undefined } : { readonly slotProps: Props })

// A part with other elements of the same meaning lets the call pick one.
type TagOption<T extends HtmlTag, Alternates extends HtmlTag> = [Alternates] extends [never] ? {} : { readonly as?: T }

type PartArguments<T extends HtmlTag, Props, CN, C extends Children, Alternates extends HtmlTag> = {} extends Props
  ? [options?: PartCallOptions<T, Props, CN> & TagOption<T, Alternates>, ...children: C]
  : [options: PartCallOptions<T, Props, CN> & TagOption<T, Alternates>, ...children: C]

/**
 * A part function that always draws its element: `(ui, handle, options, ...children)`.
 *
 * @since 0.1.0
 * @category Parts
 */
export type RequiredPartFn<
  P extends Primitive,
  T extends HtmlTag,
  S extends SlotName<P> = SlotName<P>,
  Alternates extends HtmlTag = never,
> = <CN = never, const C extends Children = Children, As extends T | Alternates = T>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<P>,
  ...args: PartArguments<As, PropsOf<P, S>, CN, C, Alternates>
) => TemplateElement<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>>

/**
 * A part function that draws its element only while the primitive says the part is present,
 * such as a dialog's content while it is open.
 *
 * @since 0.1.0
 * @category Parts
 */
export type OptionalPartFn<
  P extends Primitive,
  T extends HtmlTag,
  S extends SlotName<P> = SlotName<P>,
  Alternates extends HtmlTag = never,
> = <CN = never, const C extends Children = Children, As extends T | Alternates = T>(
  ui: Page.TemplateUI,
  handle: PrimitiveParts<P>,
  ...args: PartArguments<As, PropsOf<P, S>, CN, C, Alternates>
) => TemplateNode<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>>

/**
 * The part functions `createParts` returns: one per slot, named in PascalCase, so the slot
 * `group-label` becomes `GroupLabel`.
 *
 * @since 0.1.0
 * @category Parts
 */
export type PartsMap<P extends Primitive, S extends Readonly<Record<string, SlotSpec>>> = {
  readonly [K in keyof S & SlotName<P> as PascalCase<K>]: IsOptionalSlot<S[K]> extends true
    ? OptionalPartFn<P, SlotTagOf<S[K]>, K, AlternateTagOf<S[K]>>
    : RequiredPartFn<P, SlotTagOf<S[K]>, K, AlternateTagOf<S[K]>>
}

const toPascal = (slot: string): string =>
  slot
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("")

/**
 * Generates typed, white-label PascalCase part builders from any headless primitive and a
 * slot-to-HTML-tag map.
 *
 * The map must name every slot of the primitive: a slot left out is a part nobody can draw.
 *
 * @example
 * ```ts
 * import { switchPrimitive, type SwitchOptions } from "@ui-sdk/core/switch"
 * import { createParts, localPrimitive, makePrimitive, type PrimitiveInit } from "@adeptus/ui/primitive"
 *
 * const parts = createParts(switchPrimitive, {
 *   root: { tag: "button", defaultAttrs: { type: "button" } },
 *   thumb: "span",
 *   input: "input",
 * })
 *
 * export const Toggle = {
 *   make: (options: PrimitiveInit<SwitchOptions>) => makePrimitive(switchPrimitive, options),
 *   local: (options: PrimitiveInit<SwitchOptions>) => localPrimitive(switchPrimitive, options),
 *   ...parts,
 * }
 * ```
 *
 * @since 0.1.0
 * @category Parts
 */
export function createParts<P extends Primitive, const S extends Readonly<Record<string, SlotSpec>>>(
  primitive: P,
  // Every slot of the primitive gets a part: a slot left out is a part people cannot draw.
  slots: S & Record<Exclude<keyof S, SlotName<P>>, never> & Record<SlotName<P>, SlotSpec>,
): PartsMap<P, S> {
  const parts: Record<string, unknown> = {}
  const specs = Object.entries(slots)
  const featureOf = (spec: SlotSpec) => (typeof spec === "string" ? undefined : spec.feature)
  // The control's slots and those its features add, which slots inherit props from.
  const schema: object = Object.assign(
    {},
    primitive.slots,
    ...specs.flatMap(([, spec]) => {
      const feature = featureOf(spec)
      return feature === undefined ? [] : [feature.slots]
    }),
  )

  for (const [slotName, spec] of specs) {
    const fixed = typeof spec === "string" ? spec : spec.tag
    const alternates = typeof spec === "string" ? [] : (spec.as ?? [])
    const unlinked = typeof spec === "string" ? undefined : spec.unlinked
    const optional = typeof spec === "object" && spec.optional === true
    const defaultAttrs = typeof spec === "object" ? spec.defaultAttrs : undefined
    const plan = planOf(schema, slotName, featureOf(spec))

    const fn = (
      ui: Page.TemplateUI,
      handle: PrimitiveParts<Primitive>,
      options?: PartCallOptions<HtmlTag, object, unknown> & { readonly as?: HtmlTag },
      ...children: ReadonlyArray<Child<unknown, unknown>>
    ) => {
      const tag = alternates.find((alternate) => alternate === options?.as) ?? fixed
      const attrs = defaultAttrs ? { ...defaultAttrs, ...options?.attrs } : options?.attrs
      return drawSlot(ui, handle, slotName, plan, options?.slotProps, {}, {}, false, {
        draw: (slotPart, pass) => {
          const draw = () =>
            unlinked === undefined
              ? drawElement(ui, tag, slotPart, attrs, pass, children)
              : drawLinked(ui, slotPart, { linked: tag, unlinked }, attrs, pass(children))
          return optional ? ui.when(slotPart.present, draw) : draw()
        },
        pending: () => (optional ? ui.when(false, () => ui.el(tag, {})) : ui.el(tag, {})),
      })
    }

    parts[toPascal(slotName)] = fn
  }

  // Object.entries erases the association between each literal slot, its
  // PascalCase key and its tag. The loop above builds exactly that mapping.
  return Object.freeze(parts) as PartsMap<P, S>
}
