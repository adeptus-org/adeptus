import { Boolean as Bool, Clock, Context, Duration, Effect, Match, MutableRef, Option, Predicate } from "effect"
import { uuidV4Unsafe } from "effect/crypto/SecureRandom"
import type { RegionOverrideMode } from "../core/inspector/Inspector"
import { Inspection as InspectionReference } from "../renderer/template/MountInspection"
import type { MountHooks, MountInspector, MountObserver } from "../renderer/template/MountInspection"
import { observeMount } from "./InspectMount"
export type { RegionOverrideMode } from "../core/inspector/Inspector"

/** Live handle bound to a mounted component DOM root.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface ComponentHandle {
  readonly id: string
  readonly element: Element
  readonly name?: string | undefined
  /** Slot or explicit key within this component's parent. */
  readonly identity?: { readonly kind: "key" | "position"; readonly value: string; readonly local: boolean } | undefined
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

/** Live handle bound to a mounted `Page.ref` DOM element.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RefHandle {
  readonly id: string
  readonly element: Element
  readonly capture: unknown
  readonly isActive: () => boolean
  readonly remount: () => void
}

/** Live handle bound to a mounted `ui.stream` region DOM wrapper.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RegionHandle {
  readonly id: string
  readonly regionId: string
  readonly element: Element
  readonly name: string
  readonly getRealState: () => "Loading" | "Ready" | "Failed"
  readonly getOverride: () => RegionOverrideMode
  readonly setOverride: (mode: RegionOverrideMode) => void
}

/** Live handle bound to a mounted `Page.template` root element (layout or page).
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface TemplateHandle {
  readonly id: string
  readonly element: Element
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

/** Live handle bound to a mounted `Outlet` root element for route-level Loading/Error overrides.
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface ScreenHandle {
  readonly id: string
  readonly element: HTMLElement
  readonly getRouteId: () => string | null
  readonly getRealScreen: () => string
  readonly getOverride: () => RegionOverrideMode
  readonly setOverride: (mode: RegionOverrideMode) => void
}

interface RedrawTracker {
  total: number
  lastAt: number
  recent: Array<number>
}
/** How often a mounted component has been drawn again: in all (`total`), in the last
 * second (`perSecond`), and when last (`lastAt`, in milliseconds).
 *
 * @since 0.1.0
 * @category Inspection
 */
export interface RedrawStats {
  readonly total: number
  readonly perSecond: number
  readonly lastAt: number
}

/** One handle of the chain from the root layout to a picked element: a template with
 * the stream regions it owns, a component, or a region.
 *
 * @since 0.1.0
 * @category Inspection
 */
export type AncestorHandle =
  | { readonly _tag: "Template"; readonly handle: TemplateHandle; readonly regions: ReadonlyArray<RegionHandle> }
  | { readonly _tag: "Component"; readonly handle: ComponentHandle }
  | { readonly _tag: "Region"; readonly handle: RegionHandle }

/** What an element of the document belongs to, as an inspection finds it walking up
 * from it: the nearest template, component, ref, region and screen, the regions its
 * template owns, and every ancestor handle.
 *
 * @since 0.1.0
 * @category Inspection
 */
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

const handles = <Fields extends object, E extends Element = Element>(prefix: string) => {
  type Handle = Fields & { readonly id: string; readonly element: E }
  const byId = new Map<string, Handle>()
  const byNode = new WeakMap<Element, Handle>()
  const forget = (element: Element) => {
    const current = byNode.get(element)
    if (current) byId.delete(current.id)
    byNode.delete(element)
  }
  return {
    register: (element: E, fields: Fields): Handle => {
      const id = byNode.get(element)?.id ?? `${prefix}-${uuidV4Unsafe()}`
      const handle = { ...fields, id, element }
      byNode.set(element, handle)
      byId.set(id, handle)
      return handle
    },
    at: (element: Element) => byNode.get(element),
    get: (id: string) => Option.fromUndefinedOr(byId.get(id)),
    mounted: () => Array.from(byId.values()).filter((handle) => handle.element.isConnected),
    forget,
    clear: () => {
      for (const { element } of byId.values()) forget(element)
    },
  }
}

/** Registrations and redraw counts belong to one inspector, even with nested
 * routers or the same route mounted in multiple roots. Redraws are timed on `clock`. */
const makeTables = (clock: Clock.Clock) => {
  const components = handles<Omit<ComponentHandle, "id" | "element">>("cmp")
  const templates = handles<Omit<TemplateHandle, "id" | "element">>("tpl")
  const refs = handles<Omit<RefHandle, "id" | "element">>("ref")
  const regions = handles<Omit<RegionHandle, "id" | "element">>("reg")
  const screens = handles<Omit<ScreenHandle, "id" | "element">, HTMLElement>("scr")

  const patches = MutableRef.make(0)
  const listenerChanges = MutableRef.make(0)
  const refChanges = MutableRef.make(0)
  const redrawTrackers = new WeakMap<Element, RedrawTracker>()

  const monotonicMillis = () => Duration.toMillis(Duration.nanos(clock.monotonicTimeNanosUnsafe()))
  /** Records a live redraw for a mounted `Page.component` element (dev-only). */
  const recordComponentRedraw = (element: Element): void => {
    const now = monotonicMillis()
    const lastAt = clock.currentTimeMillisUnsafe()
    const existing = redrawTrackers.get(element)
    if (existing) {
      existing.total += 1
      existing.lastAt = lastAt
      existing.recent.push(now)
      const cutoff = now - 1000
      while ((existing.recent[0] ?? Infinity) < cutoff) existing.recent.shift()
      return
    }
    redrawTrackers.set(element, { total: 1, lastAt, recent: [now] })
  }

  const getComponentRedrawStats = (element: Element): RedrawStats => {
    const tracker = redrawTrackers.get(element)
    if (!tracker) return { total: 0, perSecond: 0, lastAt: 0 }
    const cutoff = monotonicMillis() - 1000
    while ((tracker.recent[0] ?? Infinity) < cutoff) tracker.recent.shift()
    return { total: tracker.total, perSecond: tracker.recent.length, lastAt: tracker.lastAt }
  }

  /** Returns stream regions directly owned by `tpl` (i.e. whose nearest enclosing template is `tpl`). */
  const directRegionsOf = (tpl: TemplateHandle): ReadonlyArray<RegionHandle> => {
    const out: Array<RegionHandle> = []
    for (const reg of regions.mounted()) {
      if (!tpl.element.contains(reg.element)) continue
      let cur: Element | null = reg.element.parentElement
      let owner: TemplateHandle | undefined
      while (cur !== null) {
        const found = templates.at(cur)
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
  const inspectElement = (root: Element, target: Element): ResolvedDomInspection => {
    let template: Option.Option<TemplateHandle> = Option.none()
    let component: Option.Option<ComponentHandle> = Option.none()
    let ref: Option.Option<RefHandle> = Option.none()
    let region: Option.Option<RegionHandle> = Option.none()
    let screen: Option.Option<ScreenHandle> = Option.none()
    const collected: Array<AncestorHandle> = []
    let cur: Element | null = root.contains(target) ? target : null
    while (cur !== null) {
      const cmp = components.at(cur)
      if (cmp) {
        if (Option.isNone(component)) component = Option.some(cmp)
        collected.push({ _tag: "Component", handle: cmp })
      }
      const reg = regions.at(cur)
      if (reg) {
        if (Option.isNone(region)) region = Option.some(reg)
        collected.push({ _tag: "Region", handle: reg })
      }
      const tpl = templates.at(cur)
      if (tpl) {
        if (Option.isNone(template)) template = Option.some(tpl)
        collected.push({ _tag: "Template", handle: tpl, regions: directRegionsOf(tpl) })
      }
      if (Option.isNone(ref)) ref = Option.fromUndefinedOr(refs.at(cur))
      if (Option.isNone(screen)) screen = Option.fromUndefinedOr(screens.at(cur))
      if (cur === root) break
      cur = cur.parentElement
    }
    if (Option.isNone(screen)) screen = Option.fromUndefinedOr(screens.at(root))
    const ownedRegions = Option.match(template, {
      onNone: (): ReadonlyArray<RegionHandle> => [],
      onSome: (t) => directRegionsOf(t),
    })
    return { template, component, ref, region, regions: ownedRegions, screen, ancestors: collected.reverse() }
  }

  return {
    dispose: () => {
      for (const table of [components, templates, refs, regions, screens]) table.clear()
    },
    resetAllRedrawStats: () => {
      for (const cmp of components.mounted()) redrawTrackers.delete(cmp.element)
    },
    recordPatch: () => {
      MutableRef.increment(patches)
    },
    patchCount: () => MutableRef.get(patches),
    recordListenerChange: () => {
      MutableRef.increment(listenerChanges)
    },
    recordRefChange: () => {
      MutableRef.increment(refChanges)
    },
    workCounts: () => ({
      patches: MutableRef.get(patches),
      listenerChanges: MutableRef.get(listenerChanges),
      refChanges: MutableRef.get(refChanges),
    }),
    recordComponentRedraw,
    getComponentRedrawStats,
    inspectElement,
    listMountedTemplates: templates.mounted,
    listMountedComponents: components.mounted,
    listMountedRegions: regions.mounted,
    registerComponent: components.register,
    registerRef: refs.register,
    registerRegion: regions.register,
    registerTemplate: templates.register,
    registerScreen: screens.register,
    unregisterScreen: screens.forget,
    unregisterRef: refs.forget,
    unregisterTemplate: templates.forget,
    unregisterRegion: regions.forget,
    unregisterComponent: (element: Element) => {
      components.forget(element)
      redrawTrackers.delete(element)
    },
    unregisterElement: (element: Element) => {
      for (const table of [components, templates, refs, regions]) table.forget(element)
      redrawTrackers.delete(element)
    },
    getComponentById: components.get,
    getTemplateById: templates.get,
    getRefById: refs.get,
    getRegionById: regions.get,
    getScreenById: screens.get,
    findTemplateByRouteId: (id: string, root?: Element) =>
      Option.fromUndefinedOr(templates.mounted().find((t) => t.routeId === id && (!root || root.contains(t.element)))),
  }
}
/** The tables of an inspection: what the devtools read and what a mount registers.
 *
 * @since 0.2.0
 * @category Inspection
 */
export type InspectionTables = ReturnType<typeof makeTables>

/** An inspection session: its tables, and the observer of each template mount drawn
 * with it (`observe`), which registers what the mount draws in them. */
const inspectionWith = (clock: Clock.Clock) => {
  const tables = makeTables(clock)
  return { ...tables, observe: (hooks: MountHooks): MountObserver => observeMount(tables, hooks) }
}
/** An inspection made outside an Effect: its redraws are timed on the system's clock.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const makeInspection = () => inspectionWith(Clock.Clock.defaultValue())
/** An inspection session: its tables, and the observer of each template mount drawn with it.
 *
 * @since 0.1.0
 * @category Inspection
 */
export type Inspection = ReturnType<typeof makeInspection>
/** Provided by the inspector Layer: the mounts drawn with it are observed by it.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const Inspection: Context.Reference<MountInspector | undefined> = InspectionReference
/** The inspection provided in a set of services, if any.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const inspectionIn = (services: Context.Context<never>) => Context.get(services, Inspection)
/** The services an inspection session is provided as.
 *
 * @since 0.2.0
 * @category Inspection
 */
export const inspectionContext = (session: Inspection) => Context.make(Inspection, session)
/** An inspection for a scope: its redraws are timed on the app's Clock.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const scopedInspection = /* @__PURE__ */ Effect.acquireRelease(
  /* @__PURE__ */ Effect.map(Clock.Clock, inspectionWith),
  (session) => Effect.sync(session.dispose),
)

/**
 * Safely converts an arbitrary JS value (props, ref capture, SubscriptionRef value) into
 * a JSON-safe snapshot for transport over BroadcastChannel and inline editing in DevTools.
 *
 * @since 0.1.0
 * @category Inspection
 */
export const sanitizeValue = (value: unknown, depth = 0): unknown => {
  if (depth > 5) return "[MaxDepth]"
  return Match.value(value).pipe(
    Match.when(Predicate.isUndefined, () => undefined),
    Match.when(Predicate.isNull, () => null),
    Match.when(Predicate.isString, (s) => s),
    Match.when(Predicate.isBoolean, (b) => b),
    Match.when(Predicate.isNumber, (n) =>
      Bool.match(Number.isFinite(n), { onTrue: () => n, onFalse: () => String(n) }),
    ),
    Match.when(Predicate.isFunction, (fn) =>
      Bool.match(fn.name.length > 0, {
        onTrue: () => `[Function ${fn.name}]`,
        onFalse: () => "[Function]",
      }),
    ),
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
