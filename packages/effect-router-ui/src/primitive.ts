import type { Attrs, OptionsOf, Part, Primitive, PropsOf, SlotName, StateOf, TypesOf } from "@ui-sdk/core"
import {
  attrs as partAttrs,
  handlers as partHandlers,
  partState,
  present as isPresent,
  ref as coreRef,
  subscribe,
  takeOwnId,
  yieldToAuthor,
} from "@ui-sdk/core/renderer"
import { Effect, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import type { Attributes, Child, ClientNeedsOf, NeedsOf, RefBinding, TemplateElement, TemplateNode } from "effect-router/renderer/template"
import { Page } from "effect-router/web"

type Attr = string | number | boolean
type ElementEvents = NonNullable<Attributes["on"]>

/**
 * Headless UI primitive connector for template-based views:
 * - Lifecycle & teardown run inside an Effect `Scope` (`Effect.addFinalizer`).
 * - DOM binding runs through a module-level `Page.ref` with `Effect.acquireRelease`
 *   once elements are placed in the document (`whenPlaced`).
 * - Reactivity bridges per-part subscriptions onto a `SubscriptionRef`, skipping
 *   `liveOnly` writes so 60fps pointer/indicator updates never trigger template re-draws.
 * - SSR emits full ARIA and `data-slot` attributes before client hydration.
 */

export interface PrimitiveHandle<P extends Primitive> {
  readonly primitive: P
  readonly instance: ReturnType<P>
  readonly tick: SubscriptionRef.SubscriptionRef<number>
  readonly bump: () => void
  readonly watch: (part: Part) => void
  readonly destroy: () => void
}

const isBrowser = () => typeof document !== "undefined"
let primitiveCounter = 0

// The SDK's generic components declare their options in terms of this["T"].
// Specialize the callback parameters with the same value type as their wrapper.
type PrimitiveOptions<P extends Primitive, T> = [T] extends [never] ? OptionsOf<P>
  : P extends { generic?: infer G extends { options: object } } ? (G & { T: T })["options"]
  : never

/** Creates a scoped primitive instance bound to an Effect `Scope`. */
export const makePrimitive = <P extends Primitive, T = never>(
  primitive: P,
  options?: PrimitiveOptions<P, T>,
): Effect.Effect<PrimitiveHandle<P>, never, Scope.Scope> =>
  Effect.gen(function*() {
    // Primitive's constraint erases the concrete instance. This exact factory
    // constructed it with its declared options and the adapter's generated id.
    const instance = primitive({ id: `ui-${++primitiveCounter}`, ...options }) as ReturnType<P>
    const tick = yield* SubscriptionRef.make(0)
    const subscriptions = new Map<Part, () => void>()
    let destroyed = false

    const bump = () => {
      if (destroyed) return
      Effect.runSync(SubscriptionRef.update(tick, (n) => n + 1))
    }

    const watch = (part: Part) => {
      if (destroyed || !isBrowser() || subscriptions.has(part)) return
      const unsub = subscribe(part, (liveOnly, delivered) => {
        if (!liveOnly && !delivered) bump()
      })
      subscriptions.set(part, unsub)
    }

    const destroy = () => {
      if (destroyed) return
      destroyed = true
      for (const unsub of subscriptions.values()) unsub()
      subscriptions.clear()
      instance.destroy()
    }

    yield* Effect.addFinalizer(() => Effect.sync(destroy))

    return { primitive, instance, tick, bump, watch, destroy }
  })

/** Module-level `Page.ref` binding a primitive `Part` to its mounted DOM element. */
const bindPartRef = Page.ref<HTMLElement, { readonly part: Part }>()(
  (element, { part }) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const attach = coreRef(part, { by: "framework", attaches: "all" })
        attach(element)
        return attach
      }),
      (attach) => Effect.sync(() => attach(null)),
    ),
)

// The renderer compares definition by identity and captures field-by-field.
// Preserve the author's captures and keep the combined definition stable until
// either the SDK part or the author definition changes.
const bindings = new WeakMap<Part, WeakMap<object, object>>()

const partRef = <E extends HTMLElement, CN>(
  part: Part,
  author: RefBinding<E, CN> | undefined,
): RefBinding<E, CN> => {
  const sdk = bindPartRef({ part })
  if (!author) return sdk

  const byAuthor = bindings.get(part) ?? new WeakMap<object, object>()
  const definition = byAuthor.get(author.definition) ?? {}
  bindings.set(part, byAuthor)
  byAuthor.set(author.definition, definition)
  return {
    _tag: "RefBinding",
    definition,
    capture: author.capture,
    run: (element, tools, signal) =>
      Effect.andThen(sdk.run(element, tools, signal), () => author.run(element, tools, signal)),
  }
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

const mergeHandlers = (
  part: Part,
  userOn: ElementEvents | undefined,
): ElementEvents => {
  const core = partHandlers(part)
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
        const result = userHandler(event)
        if (!event.defaultPrevented) coreHandler(event)
        return result
      }
    }
  }
  return merged
}

const mergeAttributes = <E extends HTMLElement, CN>(
  part: Part,
  userAttrs: Attributes<E, CN> = {},
): Attributes<E, CN> => {
  takeOwnId(part, typeof userAttrs.id === "string" ? userAttrs.id : undefined)

  const rawCore: Attrs = yieldToAuthor(
    partAttrs(part, part.props),
    (name) => userAttrs[name] !== undefined,
    (name) => userAttrs[name],
  )
  return {
    ...rawCore,
    ...userAttrs,
    style: combineStyle(rawCore.style, userAttrs.style),
    class: combineClass(rawCore.class, userAttrs.class),
    on: mergeHandlers(part, userAttrs.on),
    ref: partRef(part, userAttrs.ref),
  }
}

type SlotArgs<P extends Primitive, S extends SlotName<P>> = {} extends PropsOf<P, S>
  ? [slotProps?: PropsOf<P, S>]
  : [slotProps: PropsOf<P, S>]

type SlotPart<P extends Primitive, S extends SlotName<P>> = Part<
  TypesOf<P>["state"], TypesOf<P>["api"], PropsOf<P, S>
>

const resolve = (handle: PrimitiveHandle<Primitive>, slot: string, slotProps: unknown) => {
  const part = handle.instance.part(slot, slotProps)
  handle.watch(part)
  return { part, present: isPresent(part, part.props) }
}

/** Resolves a slot `Part`, registers its client subscription, and checks presence.
 * For an optional SDK feature, call `handle.instance.use(feature)` before
 * resolving its slots, as the built-in Tabs wrapper does for the indicator. */
export const resolvePart = <P extends Primitive, S extends SlotName<P>>(
  handle: PrimitiveHandle<P>,
  slot: S,
  ...args: SlotArgs<P, NoInfer<S>>
): { readonly part: SlotPart<P, S>; readonly present: boolean } => resolve(handle, slot, args[0])

/** Reads the state that the primitive declares for this slot. */
export const readPartState = <P extends Primitive, S extends SlotName<P>>(
  handle: PrimitiveHandle<P>,
  slot: S,
  ...args: SlotArgs<P, NoInfer<S>>
): StateOf<P, S> => {
  const { part } = resolve(handle, slot, args[0])
  return partState(part, part.props)
}

type Children = ReadonlyArray<Child<unknown, unknown>>
type PartConfig<P extends Primitive, S extends SlotName<P>, T extends HtmlTag, CN> =
  { readonly tag: T } & PartCallOptions<T, PropsOf<P, S>, CN>

/** Renders a primitive slot as a `TemplateElement`. */
export const partEl = <
  P extends Primitive,
  S extends SlotName<P>,
  T extends HtmlTag,
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  slot: S,
  config: PartConfig<P, NoInfer<S>, T, CN>,
  ...children: C
): TemplateElement<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>> => {
  const { part } = resolve(handle, slot, config.slotProps)
  return ui.el(config.tag, mergeAttributes(part, config.attrs), ...children)
}

/** Renders a primitive slot only when `present(part)` is true. */
export const whenPart = <
  P extends Primitive,
  S extends SlotName<P>,
  T extends HtmlTag,
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  slot: S,
  config: PartConfig<P, NoInfer<S>, T, CN>,
  ...children: C
): TemplateNode<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>> => {
  const { part, present } = resolve(handle, slot, config.slotProps)
  return ui.when(present, () => ui.el(config.tag, mergeAttributes(part, config.attrs), ...children))
}

// `createParts` factory --------------------------------------------------------------

export type HtmlTag = keyof HTMLElementTagNameMap

export type SlotSpec =
  | HtmlTag
  | {
    readonly tag: HtmlTag
    readonly optional?: boolean
    readonly defaultAttrs?: Record<string, Attr>
  }

type SlotTagOf<S extends SlotSpec> = S extends HtmlTag ? S : S extends { readonly tag: infer T extends HtmlTag } ? T : never
type IsOptionalSlot<S extends SlotSpec> = S extends { readonly optional: true } ? true : false

type PascalCase<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Capitalize<Head>}${PascalCase<Tail>}`
  : Capitalize<S>

export type PartCallOptions<T extends HtmlTag, Props = Record<string, unknown>, CN = never> =
  & { readonly attrs?: Attributes<HTMLElementTagNameMap[T], CN> }
  & ({} extends Props ? { readonly slotProps?: Props } : { readonly slotProps: Props })

type PartArguments<T extends HtmlTag, Props, CN, C extends Children> = {} extends Props
  ? [options?: PartCallOptions<T, Props, CN>, ...children: C]
  : [options: PartCallOptions<T, Props, CN>, ...children: C]

export type RequiredPartFn<P extends Primitive, T extends HtmlTag, S extends SlotName<P> = SlotName<P>> = <
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  ...args: PartArguments<T, PropsOf<P, S>, CN, C>
) => TemplateElement<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>>

export type OptionalPartFn<P extends Primitive, T extends HtmlTag, S extends SlotName<P> = SlotName<P>> = <
  CN = never,
  const C extends Children = Children,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  ...args: PartArguments<T, PropsOf<P, S>, CN, C>
) => TemplateNode<NeedsOf<C[number]>, CN | ClientNeedsOf<C[number]>>

export type PartsMap<P extends Primitive, S extends Readonly<Record<string, SlotSpec>>> = {
  readonly [K in keyof S & SlotName<P> as PascalCase<K>]: IsOptionalSlot<S[K]> extends true
    ? OptionalPartFn<P, SlotTagOf<S[K]>, K>
    : RequiredPartFn<P, SlotTagOf<S[K]>, K>
}

const toPascal = (slot: string): string =>
  slot
    .split("-")
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ""))
    .join("")

/**
 * Generates typed, white-label PascalCase part builders from any headless primitive
 * and a slot-to-HTML-tag map.
 */
export function createParts<
  P extends Primitive,
  const S extends Readonly<Record<string, SlotSpec>>,
>(
  _primitive: P,
  slots: S & Record<Exclude<keyof S, SlotName<P>>, never>,
): PartsMap<P, S> {
  const parts: Record<string, unknown> = {}

  for (const [slotName, spec] of Object.entries(slots)) {
    const tag = typeof spec === "string" ? spec : spec.tag
    const optional = typeof spec === "object" && spec.optional === true
    const defaultAttrs = typeof spec === "object" ? spec.defaultAttrs : undefined

    const fn = (
      ui: Page.TemplateUI,
      handle: PrimitiveHandle<Primitive>,
      options?: PartCallOptions<HtmlTag, object, unknown>,
      ...children: ReadonlyArray<Child<unknown, unknown>>
    ) => {
      const attrs = defaultAttrs
        ? { ...defaultAttrs, ...options?.attrs }
        : options?.attrs
      const config = { tag, slotProps: options?.slotProps, attrs }
      return optional ? whenPart(ui, handle, slotName, config, ...children) : partEl(ui, handle, slotName, config, ...children)
    }

    parts[toPascal(slotName)] = fn
  }

  // Object.entries erases the association between each literal slot, its
  // PascalCase key and its tag. The loop above builds exactly that mapping.
  return Object.freeze(parts) as PartsMap<P, S>
}
