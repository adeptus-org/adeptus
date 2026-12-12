import { Boolean as Bool, Effect, Match, Option, Predicate } from "effect"
import type { Result } from "effect"
import type { TemplateElement } from "./Nodes"
import type { Description, ElementDescription } from "./Description"
import type { InvalidTemplate } from "./errors"

/**
 * Dev-only live inspection registry for mounted template components (`Page.component`),
 * element refs (`Page.ref`), and streamed resource regions (`ui.stream`).
 *
 * Zero production overhead: nothing is allocated or tracked unless `enableInspection()`
 * has been acquired by DevTools.
 */

let activeInspectors = 0
let nextHandleId = 1

export const isInspectionEnabled = (): boolean => activeInspectors > 0

/** Acquires inspection mode for the lifetime of a Scope (used by Devtools.layer). */
export const enableInspection = (): (() => void) => {
  activeInspectors += 1
  let released = false
  return () => {
    if (released) return
    released = true
    activeInspectors = Math.max(0, activeInspectors - 1)
  }
}

export type RegionOverrideMode = "live" | "loading" | "error"

/** Pre-description metadata attached to a `Page.component` root element in dev mode. */
export interface ComponentTemplateMeta {
  readonly uses: ReadonlyArray<string>
  readonly getProps: () => unknown
  readonly getOriginalProps: () => unknown
  readonly hasPropOverride: () => boolean
  readonly setProps: (next: unknown) => void
  readonly resetProps: () => void
  readonly getFollows: () => Readonly<Record<string, unknown>>
  readonly setFollow: (name: string, next: unknown) => Effect.Effect<void>
  readonly drawAgain: () => TemplateElement<unknown, unknown>
}

/** Described metadata carried onto `ElementDescription` for `TemplateDom`. */
export interface ComponentDescriptionMeta {
  readonly uses: ReadonlyArray<string>
  readonly getProps: () => unknown
  readonly getOriginalProps: () => unknown
  readonly hasPropOverride: () => boolean
  readonly setProps: (next: unknown) => void
  readonly resetProps: () => void
  readonly getFollows: () => Readonly<Record<string, unknown>>
  readonly setFollow: (name: string, next: unknown) => Effect.Effect<void>
  readonly again: () => Result.Result<ElementDescription, InvalidTemplate>
}

/** Described metadata carried onto a `ui.stream` region wrapper `ElementDescription`. */
export interface RegionDescriptionMeta {
  readonly regionId: string
  readonly name: string
  readonly realState: "Loading" | "Ready" | "Failed"
  readonly renderMode: (mode: RegionOverrideMode) => Result.Result<{
    readonly stateTag: "Loading" | "Ready" | "Failed"
    readonly children: ReadonlyArray<Description>
  }, InvalidTemplate>
}

/** Live handle bound to a mounted component DOM root. */
export interface ComponentHandle {
  readonly id: string
  readonly element: HTMLElement
  readonly uses: ReadonlyArray<string>
  readonly getProps: () => unknown
  readonly getOriginalProps: () => unknown
  readonly hasPropOverride: () => boolean
  readonly setProps: (next: unknown) => void
  readonly resetProps: () => void
  readonly getFollows: () => Readonly<Record<string, unknown>>
  readonly setFollow: (name: string, next: unknown) => Effect.Effect<void>
  readonly redraw: () => void
}

/** Live handle bound to a mounted `Page.ref` DOM element. */
export interface RefHandle {
  readonly id: string
  readonly element: HTMLElement
  readonly capture: unknown
  readonly isActive: () => boolean
  readonly remount: () => void
}

/** Live handle bound to a mounted `ui.stream` region DOM wrapper. */
export interface RegionHandle {
  readonly id: string
  readonly regionId: string
  readonly element: HTMLElement
  readonly name: string
  readonly getRealState: () => "Loading" | "Ready" | "Failed"
  readonly getOverride: () => RegionOverrideMode
  readonly setOverride: (mode: RegionOverrideMode) => void
}

/** Pre-description metadata attached to a `Page.template` root element in dev mode. */
export interface TemplateTemplateMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly drawAgain: () => TemplateElement<unknown, unknown>
}

/** Described metadata carried onto a `Page.template` root `ElementDescription`. */
export interface TemplateDescriptionMeta {
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly again: () => Result.Result<ElementDescription, InvalidTemplate>
}

/** Live handle bound to a mounted `Page.template` root element (layout or page). */
export interface TemplateHandle {
  readonly id: string
  readonly element: HTMLElement
  readonly routeId: string
  readonly getData: () => unknown
  readonly getOriginalData: () => unknown
  readonly hasDataOverride: () => boolean
  readonly setData: (next: unknown) => void
  readonly resetData: () => void
  readonly getParams: () => unknown
  readonly getSearch: () => unknown
  readonly redraw: () => void
}

/** Live handle bound to a mounted `Outlet` root element for route-level Loading/Error overrides. */
export interface ScreenHandle {
  readonly id: string
  readonly element: HTMLElement
  readonly getRouteId: () => string | null
  readonly getRealScreen: () => string
  readonly getOverride: () => RegionOverrideMode
  readonly setOverride: (mode: RegionOverrideMode) => void
}

// WeakMaps linking template nodes -> descriptions -> mounted DOM elements
export const componentTemplateMeta = new WeakMap<TemplateElement<unknown, unknown>, ComponentTemplateMeta>()
export const componentDescriptionMeta = new WeakMap<ElementDescription, ComponentDescriptionMeta>()
export const templateTemplateMeta = new WeakMap<TemplateElement<unknown, unknown>, TemplateTemplateMeta>()
export const templateDescriptionMeta = new WeakMap<ElementDescription, TemplateDescriptionMeta>()
export const regionDescriptionMeta = new WeakMap<ElementDescription, RegionDescriptionMeta>()

const domComponents = new WeakMap<Element, ComponentHandle>()
const domTemplates = new WeakMap<Element, TemplateHandle>()
const domRefs = new WeakMap<Element, RefHandle>()
const domRegions = new WeakMap<Element, RegionHandle>()
const domScreens = new WeakMap<Element, ScreenHandle>()

const componentsById = new Map<string, ComponentHandle>()
const templatesById = new Map<string, TemplateHandle>()
const refsById = new Map<string, RefHandle>()
const regionsById = new Map<string, RegionHandle>()
const screensById = new Map<string, ScreenHandle>()

interface RedrawTracker {
  total: number
  lastAt: number
  recent: Array<number>
}
const redrawTrackers = new WeakMap<Element, RedrawTracker>()

/** Records a live redraw for a mounted `Page.component` element (dev-only). */
export const recordComponentRedraw = (element: Element): void => {
  const now = Date.now()
  const existing = redrawTrackers.get(element)
  if (existing) {
    existing.total += 1
    existing.lastAt = now
    existing.recent.push(now)
    const cutoff = now - 1000
    while (existing.recent.length > 0 && existing.recent[0]! < cutoff) existing.recent.shift()
    return
  }
  redrawTrackers.set(element, { total: 1, lastAt: now, recent: [now] })
}

export interface RedrawStats {
  readonly total: number
  readonly perSecond: number
  readonly lastAt: number
}

export const getComponentRedrawStats = (element: Element): RedrawStats => {
  const tracker = redrawTrackers.get(element)
  if (!tracker) return { total: 0, perSecond: 0, lastAt: 0 }
  const cutoff = Date.now() - 1000
  while (tracker.recent.length > 0 && tracker.recent[0]! < cutoff) tracker.recent.shift()
  return { total: tracker.total, perSecond: tracker.recent.length, lastAt: tracker.lastAt }
}

export const resetAllRedrawStats = (): void => {
  for (const cmp of componentsById.values()) {
    redrawTrackers.delete(cmp.element)
  }
}

export const listMountedTemplates = (): ReadonlyArray<TemplateHandle> =>
  Array.from(templatesById.values()).filter((h) => h.element.isConnected)

export const listMountedComponents = (): ReadonlyArray<ComponentHandle> =>
  Array.from(componentsById.values()).filter((h) => h.element.isConnected)

export const listMountedRegions = (): ReadonlyArray<RegionHandle> =>
  Array.from(regionsById.values()).filter((h) => h.element.isConnected)

const makeId = (prefix: string): string => `${prefix}-${nextHandleId++}`

export const registerComponent = (element: HTMLElement, handle: Omit<ComponentHandle, "id" | "element">): ComponentHandle => {
  const existing = domComponents.get(element)
  const id = Option.match(Option.fromUndefinedOr(existing), {
    onNone: () => makeId("cmp"),
    onSome: (prev) => prev.id,
  })
  const full: ComponentHandle = { id, element, ...handle }
  domComponents.set(element, full)
  componentsById.set(id, full)
  return full
}

export const registerRef = (element: HTMLElement, handle: Omit<RefHandle, "id" | "element">): RefHandle => {
  const existing = domRefs.get(element)
  const id = Option.match(Option.fromUndefinedOr(existing), {
    onNone: () => makeId("ref"),
    onSome: (prev) => prev.id,
  })
  const full: RefHandle = { id, element, ...handle }
  domRefs.set(element, full)
  refsById.set(id, full)
  return full
}

export const registerRegion = (element: HTMLElement, handle: Omit<RegionHandle, "id" | "element">): RegionHandle => {
  const existing = domRegions.get(element)
  const id = Option.match(Option.fromUndefinedOr(existing), {
    onNone: () => makeId("reg"),
    onSome: (prev) => prev.id,
  })
  const full: RegionHandle = { id, element, ...handle }
  domRegions.set(element, full)
  regionsById.set(id, full)
  return full
}

export const registerTemplate = (element: HTMLElement, handle: Omit<TemplateHandle, "id" | "element">): TemplateHandle => {
  const existing = domTemplates.get(element)
  const id = Option.match(Option.fromUndefinedOr(existing), {
    onNone: () => makeId("tpl"),
    onSome: (prev) => prev.id,
  })
  const full: TemplateHandle = { id, element, ...handle }
  domTemplates.set(element, full)
  templatesById.set(id, full)
  return full
}

export const registerScreen = (element: HTMLElement, handle: Omit<ScreenHandle, "id" | "element">): ScreenHandle => {
  const existing = domScreens.get(element)
  const id = Option.match(Option.fromUndefinedOr(existing), {
    onNone: () => makeId("scr"),
    onSome: (prev) => prev.id,
  })
  const full: ScreenHandle = { id, element, ...handle }
  domScreens.set(element, full)
  screensById.set(id, full)
  return full
}

export const unregisterScreen = (element: Element): void => {
  Option.match(Option.fromUndefinedOr(domScreens.get(element)), {
    onNone: () => {},
    onSome: (h) => {
      domScreens.delete(element)
      screensById.delete(h.id)
    },
  })
}

export const unregisterElement = (element: Element): void => {
  Option.match(Option.fromUndefinedOr(domComponents.get(element)), {
    onNone: () => {},
    onSome: (h) => {
      domComponents.delete(element)
      componentsById.delete(h.id)
    },
  })
  Option.match(Option.fromUndefinedOr(domTemplates.get(element)), {
    onNone: () => {},
    onSome: (h) => {
      domTemplates.delete(element)
      templatesById.delete(h.id)
    },
  })
  Option.match(Option.fromUndefinedOr(domRefs.get(element)), {
    onNone: () => {},
    onSome: (h) => {
      domRefs.delete(element)
      refsById.delete(h.id)
    },
  })
  Option.match(Option.fromUndefinedOr(domRegions.get(element)), {
    onNone: () => {},
    onSome: (h) => {
      domRegions.delete(element)
      regionsById.delete(h.id)
    },
  })
}

export const getComponentById = (id: string): Option.Option<ComponentHandle> => Option.fromUndefinedOr(componentsById.get(id))
export const getTemplateById = (id: string): Option.Option<TemplateHandle> => Option.fromUndefinedOr(templatesById.get(id))
export const getRefById = (id: string): Option.Option<RefHandle> => Option.fromUndefinedOr(refsById.get(id))
export const getRegionById = (id: string): Option.Option<RegionHandle> => Option.fromUndefinedOr(regionsById.get(id))
export const getScreenById = (id: string): Option.Option<ScreenHandle> => Option.fromUndefinedOr(screensById.get(id))

/** Finds a currently mounted `Page.template` handle by its `routeId` (used to re-anchor after Live restore). */
export const findTemplateByRouteId = (routeId: string): Option.Option<TemplateHandle> => {
  for (const tpl of templatesById.values()) {
    if (tpl.routeId === routeId && tpl.element.isConnected) return Option.some(tpl)
  }
  return Option.none()
}

export type AncestorHandle =
  | { readonly _tag: "Template"; readonly handle: TemplateHandle; readonly regions: ReadonlyArray<RegionHandle> }
  | { readonly _tag: "Component"; readonly handle: ComponentHandle }
  | { readonly _tag: "Region"; readonly handle: RegionHandle }

export interface ResolvedDomInspection {
  readonly template: Option.Option<TemplateHandle>
  readonly component: Option.Option<ComponentHandle>
  readonly ref: Option.Option<RefHandle>
  readonly region: Option.Option<RegionHandle>
  readonly regions: ReadonlyArray<RegionHandle>
  readonly screen: Option.Option<ScreenHandle>
  /** Outer-to-inner ancestor chain from root layout down to the picked element's innermost template/region/component. */
  readonly ancestors: ReadonlyArray<AncestorHandle>
}

/** Returns stream regions directly owned by `tpl` (i.e. whose nearest enclosing template is `tpl`). */
const directRegionsOf = (tpl: TemplateHandle): ReadonlyArray<RegionHandle> => {
  const out: Array<RegionHandle> = []
  for (const reg of regionsById.values()) {
    if (!tpl.element.contains(reg.element)) continue
    let cur: Element | null = reg.element.parentElement
    let owner: TemplateHandle | undefined
    while (cur !== null) {
      const found = domTemplates.get(cur)
      if (found) {
        owner = found
        break
      }
      if (cur === tpl.element) break
      cur = cur.parentElement
    }
    if (owner === tpl) out.push(reg)
  }
  return out
}

/** Walks up from `target` to `root` to find the full outer-to-inner ancestor chain plus direct handles. */
export const inspectElement = (root: Element, target: Element): ResolvedDomInspection => {
  let template: Option.Option<TemplateHandle> = Option.none()
  let component: Option.Option<ComponentHandle> = Option.none()
  let ref: Option.Option<RefHandle> = Option.none()
  let region: Option.Option<RegionHandle> = Option.none()
  let screen: Option.Option<ScreenHandle> = Option.none()
  const collected: Array<AncestorHandle> = []
  let cur: Element | null = target
  while (cur !== null) {
    const cmp = domComponents.get(cur)
    if (cmp) {
      if (Option.isNone(component)) component = Option.some(cmp)
      collected.push({ _tag: "Component", handle: cmp })
    }
    const reg = domRegions.get(cur)
    if (reg) {
      if (Option.isNone(region)) region = Option.some(reg)
      collected.push({ _tag: "Region", handle: reg })
    }
    const tpl = domTemplates.get(cur)
    if (tpl) {
      if (Option.isNone(template)) template = Option.some(tpl)
      collected.push({ _tag: "Template", handle: tpl, regions: directRegionsOf(tpl) })
    }
    if (Option.isNone(ref)) ref = Option.fromUndefinedOr(domRefs.get(cur))
    if (Option.isNone(screen)) screen = Option.fromUndefinedOr(domScreens.get(cur))
    if (cur === root) break
    cur = cur.parentElement
  }
  if (Option.isNone(screen)) screen = Option.fromUndefinedOr(domScreens.get(root))
  const regions = Option.match(template, {
    onNone: () => [] as ReadonlyArray<RegionHandle>,
    onSome: (t) => directRegionsOf(t),
  })
  return { template, component, ref, region, regions, screen, ancestors: collected.reverse() }
}

/**
 * Safely converts an arbitrary JS value (props, ref capture, SubscriptionRef value) into
 * a JSON-safe snapshot for transport over BroadcastChannel and inline editing in DevTools.
 */
export const sanitizeValue = (value: unknown, depth = 0): unknown => {
  if (depth > 5) return "[MaxDepth]"
  return Match.value(value).pipe(
    Match.when(Predicate.isUndefined, () => undefined),
    Match.when(Predicate.isNull, () => null),
    Match.when(Predicate.isString, (s) => s),
    Match.when(Predicate.isBoolean, (b) => b),
    Match.when(Predicate.isNumber, (n) => Bool.match(Number.isFinite(n), { onTrue: () => n, onFalse: () => String(n) })),
    Match.when(Predicate.isFunction, (fn) =>
      Bool.match(fn.name.length > 0, {
        onTrue: () => `[Function ${fn.name}]`,
        onFalse: () => "[Function]",
      })),
    Match.when(Predicate.isSymbol, (sym) => sym.toString()),
    Match.when(Array.isArray, (arr) => arr.slice(0, 50).map((item) => sanitizeValue(item, depth + 1))),
    Match.when(Predicate.isDate, (d) => d.toISOString()),
    Match.when(Predicate.isObject, (obj) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(obj).slice(0, 50)) {
        const sanitized = sanitizeValue(v, depth + 1)
        if (sanitized !== undefined) out[k] = sanitized
      }
      return out
    }),
    Match.orElse((other) => String(other)),
  )
}
