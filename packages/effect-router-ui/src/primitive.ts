import type { Attrs, OptionsOf, Part, Primitive } from "@ui-sdk/core"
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
import type { Attributes, Child, ClientNeedsOf, NeedsOf, TemplateElement, TemplateNode } from "effect-router/renderer/template"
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
  readonly instance: ReturnType<P>
  readonly tick: SubscriptionRef.SubscriptionRef<number>
  readonly bump: () => void
  readonly watch: (part: Part) => void
  readonly destroy: () => void
}

const isBrowser = () => typeof document !== "undefined"
let primitiveCounter = 0

/** Creates a scoped primitive instance bound to an Effect `Scope`. */
export const makePrimitive = <P extends Primitive>(
  primitive: P,
  options?: OptionsOf<P>,
): Effect.Effect<PrimitiveHandle<P>, never, Scope.Scope> =>
  Effect.gen(function*() {
    const opts = { id: `ui-${++primitiveCounter}`, ...(options as Record<string, unknown> | undefined) }
    const instance = primitive(opts as never) as ReturnType<P>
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

    return { instance, tick, bump, watch, destroy }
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

const combineStyle = (coreStyle: string | undefined, userStyle: Attr | undefined): string | undefined => {
  const user = typeof userStyle === "string" ? userStyle.trim() : undefined
  if (!coreStyle) return user
  if (!user) return coreStyle
  const sep = coreStyle.endsWith(";") ? " " : "; "
  return `${coreStyle}${sep}${user}`
}

const combineClass = (coreClass: string | undefined, userClass: Attr | undefined): string | undefined => {
  const user = typeof userClass === "string" ? userClass.trim() : undefined
  if (!coreClass) return user
  if (!user) return coreClass
  return `${coreClass} ${user}`
}

const mergeHandlers = (
  part: Part,
  userOn: ElementEvents | undefined,
): ElementEvents => {
  const core = partHandlers(part) as Record<string, ((event: Event) => void) | undefined>
  const merged: Record<string, (event: Event) => void | Effect.Effect<unknown>> = {}
  if (userOn) {
    for (const [type, handler] of Object.entries(userOn)) {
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
  return merged as ElementEvents
}

const mergeAttributes = <T extends keyof HTMLElementTagNameMap>(
  part: Part,
  userAttrs: Attributes<HTMLElementTagNameMap[T]> | undefined,
): Attributes<HTMLElementTagNameMap[T]> => {
  const userRecord = (userAttrs ?? {}) as Record<string, unknown>
  const ownId = typeof userRecord.id === "string" ? userRecord.id : undefined
  takeOwnId(part, ownId)

  const rawCore: Attrs = yieldToAuthor(
    partAttrs(part, part.props),
    (name) => userRecord[name] !== undefined,
    (name) => userRecord[name] as string | undefined,
  )

  const out: Record<string, unknown> = {}

  for (const [name, value] of Object.entries(rawCore)) {
    if (value !== undefined) out[name] = value
  }

  for (const [name, value] of Object.entries(userRecord)) {
    if (name === "on" || name === "ref" || value === undefined) continue
    if (name === "style") {
      out.style = combineStyle(rawCore.style, value as Attr)
    } else if (name === "class") {
      out.class = combineClass(rawCore.class, value as Attr)
    } else {
      out[name] = value
    }
  }

  out.on = mergeHandlers(part, userAttrs?.on)
  out.ref = bindPartRef({ part })

  return out as Attributes<HTMLElementTagNameMap[T]>
}

/** Resolves a slot `Part`, registers its client subscription, and checks presence. */
export const resolvePart = <P extends Primitive>(
  handle: PrimitiveHandle<P>,
  slot: string,
  slotProps?: Record<string, unknown>,
): { readonly part: Part; readonly present: boolean } => {
  const part = handle.instance.part(slot as never, slotProps as never)
  handle.watch(part)
  return { part, present: isPresent(part, part.props) }
}

/** Reads the derived state of a slot. */
export const readPartState = <S = Record<string, unknown>>(
  handle: PrimitiveHandle<any>,
  slot: string,
  slotProps?: Record<string, unknown>,
): S => {
  const { part } = resolvePart(handle, slot, slotProps)
  return partState(part, part.props) as S
}

/** Renders a primitive slot as a `TemplateElement`. */
export const partEl = <
  T extends keyof HTMLElementTagNameMap,
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<any>,
  slot: string,
  config: {
    readonly tag: T
    readonly slotProps?: Record<string, unknown>
    readonly attrs?: Attributes<HTMLElementTagNameMap[T]>
  },
  ...children: C
): TemplateElement<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> => {
  const { part } = resolvePart(handle, slot, config.slotProps)
  return ui.el(config.tag, mergeAttributes(part, config.attrs), ...children)
}

/** Renders a primitive slot only when `present(part)` is true. */
export const whenPart = <
  T extends keyof HTMLElementTagNameMap,
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<any>,
  slot: string,
  config: {
    readonly tag: T
    readonly slotProps?: Record<string, unknown>
    readonly attrs?: Attributes<HTMLElementTagNameMap[T]>
  },
  ...children: C
): TemplateNode<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> => {
  const { part, present } = resolvePart(handle, slot, config.slotProps)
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

export interface PartCallOptions<T extends HtmlTag> {
  readonly slotProps?: Record<string, unknown>
  readonly attrs?: Attributes<HTMLElementTagNameMap[T]>
}

export type RequiredPartFn<P extends Primitive, T extends HtmlTag> = <
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  options?: PartCallOptions<T>,
  ...children: C
) => TemplateElement<NeedsOf<C[number]>, ClientNeedsOf<C[number]>>

export type OptionalPartFn<P extends Primitive, T extends HtmlTag> = <
  const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
>(
  ui: Page.TemplateUI,
  handle: PrimitiveHandle<P>,
  options?: PartCallOptions<T>,
  ...children: C
) => TemplateNode<NeedsOf<C[number]>, ClientNeedsOf<C[number]>>

export type PartsMap<P extends Primitive, S extends Readonly<Record<string, SlotSpec>>> = {
  readonly [K in keyof S & string as PascalCase<K>]: IsOptionalSlot<S[K]> extends true
    ? OptionalPartFn<P, SlotTagOf<S[K]>>
    : RequiredPartFn<P, SlotTagOf<S[K]>>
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
  slots: S,
): PartsMap<P, S> {
  const parts: Record<string, unknown> = {}

  for (const [slotName, spec] of Object.entries(slots)) {
    const tag = typeof spec === "string" ? spec : spec.tag
    const optional = typeof spec === "object" && spec.optional === true
    const defaultAttrs = typeof spec === "object" ? spec.defaultAttrs : undefined

    const fn = (
      ui: Page.TemplateUI,
      handle: PrimitiveHandle<P>,
      options?: PartCallOptions<HtmlTag>,
      ...children: ReadonlyArray<Child<unknown, unknown>>
    ) => {
      const attrs = defaultAttrs
        ? ({ ...defaultAttrs, ...options?.attrs } as Attributes<HTMLElementTagNameMap[typeof tag]>)
        : options?.attrs
      const config = { tag, slotProps: options?.slotProps, attrs }
      return optional ? whenPart(ui, handle, slotName, config, ...children) : partEl(ui, handle, slotName, config, ...children)
    }

    parts[toPascal(slotName)] = fn
  }

  return Object.freeze(parts) as PartsMap<P, S>
}
