import { Effect, Match, Option } from "effect"
import type { Scope } from "effect"
import type { RouterEvent } from "../core/journal/Event"
import type { RouterInspectionSnapshot } from "../core/inspector/Inspector"
import type { PickedAncestor, PickedElementInfo, PickedLevelSource } from "../core/inspector/ChannelProtocol"
import { parseReadableKey } from "../core/inspector/Trace"
import { inspectElement, sanitizeValue } from "../renderer/template/Inspect"

/** Compact readable CSS-like descriptor for an element: `h1.title` or `section#hero`. */
const describeElement = (el: Element): string => {
  const tag = el.tagName.toLowerCase()
  const id = el.id ? `#${el.id}` : ""
  const cls = typeof el.className === "string" && el.className.trim() !== ""
    ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}`
    : ""
  return `${tag}${id}${cls}`
}

/**
 * Counts how many `[data-router-outlet]` containers sit between `root` and `target`.
 * Depth 0 = outermost layout (or page if no layouts); depth N = Nth nested level in `snapshot.levels`.
 */
const outletDepth = (root: Element, target: Element): number => {
  let depth = 0
  let cur: Element | null = target
  while (cur && cur !== root) {
    const parent: Element | null = cur.parentElement
    if (parent && parent !== root && parent.hasAttribute("data-router-outlet")) {
      depth++
    }
    cur = parent
  }
  return depth
}

/** Resolves any DOM element under `root` to its backing route level, cache entry, and latest load event. */
export const resolveElement = (
  root: Element,
  target: Element,
  snapshot: RouterInspectionSnapshot | null,
  events: ReadonlyArray<RouterEvent>,
): PickedElementInfo | null => {
  if (!snapshot || snapshot.levels.length === 0) return null
  if (!root.contains(target)) return null
  const depth = outletDepth(root, target)
  const level = snapshot.levels[Math.min(depth, snapshot.levels.length - 1)]
  if (!level) return null

  const cacheEntry = snapshot.cache.find((c) => c.key === level.key)
  // Find the latest LoaderEnded for this key or route
  let lastLoad: Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> | undefined
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!
    if (e._tag === "LoaderEnded" && (e.key === level.key || e.route === level.routeId)) {
      lastLoad = e
      break
    }
  }
  // Check whether that load finished before the nearest NavigationEnded (blocked when-ready)
  let blockedCommit: boolean | undefined
  if (lastLoad) {
    const idx = events.indexOf(lastLoad)
    const nextEnd = events.slice(idx + 1).find((e) => e._tag === "NavigationEnded")
    blockedCommit = nextEnd !== undefined
  }

  const buildSourceForLevel = (lvl: RouterInspectionSnapshot["levels"][number]): PickedLevelSource => {
    const entry = snapshot.cache.find((c) => c.key === lvl.key)
    let load: Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> | undefined
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!
      if (e._tag === "LoaderEnded" && (e.key === lvl.key || e.route === lvl.routeId)) {
        load = e
        break
      }
    }
    let blocked: boolean | undefined
    if (load) {
      const idx = events.indexOf(load)
      const nextEnd = events.slice(idx + 1).find((e) => e._tag === "NavigationEnded")
      blocked = nextEnd !== undefined
    }
    return {
      routeId: lvl.routeId,
      levelKind: lvl.kind,
      key: lvl.key,
      guarded: lvl.guarded,
      serviceKeys: [...lvl.serviceKeys],
      ...(entry ? { stale: entry.stale, freshLeftMillis: entry.freshLeftMillis } : {}),
      builtFrom: entry ? [...entry.builtFrom] : [],
      dependents: entry ? [...entry.dependents] : [],
      ...(load ? {
        lastLoadMillis: Math.round(load.millis),
        lastLoadOrigin: load.origin ?? "client",
        lastLoadSeq: load.seq,
        ...(blocked !== undefined ? { blockedCommit: blocked } : {}),
      } : {}),
    }
  }

  const domInsp = inspectElement(root, target)
  const screenRouteId = Option.match(domInsp.screen, { onNone: () => null, onSome: (s) => s.getRouteId() })
  const toTemplateInfo = (tpl: {
    readonly id: string
    readonly routeId: string
    readonly getData: () => unknown
    readonly getOriginalData: () => unknown
    readonly hasDataOverride: () => boolean
    readonly getParams: () => unknown
    readonly getSearch: () => unknown
  }) => ({
    handleId: tpl.id,
    routeId: tpl.routeId,
    data: sanitizeValue(tpl.getData()),
    originalData: sanitizeValue(tpl.getOriginalData()),
    hasDataOverride: tpl.hasDataOverride(),
    params: sanitizeValue(tpl.getParams()),
    search: sanitizeValue(tpl.getSearch()),
  })
  const toComponentInfo = (cmp: {
    readonly id: string
    readonly uses: ReadonlyArray<string>
    readonly getProps: () => unknown
    readonly getOriginalProps: () => unknown
    readonly hasPropOverride: () => boolean
    readonly getFollows: () => Readonly<Record<string, unknown>>
  }) => {
    const rawFollows = cmp.getFollows()
    const follows: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rawFollows)) {
      follows[k] = sanitizeValue(v)
    }
    return {
      handleId: cmp.id,
      uses: [...cmp.uses],
      props: sanitizeValue(cmp.getProps()),
      originalProps: sanitizeValue(cmp.getOriginalProps()),
      hasPropOverride: cmp.hasPropOverride(),
      follows,
    }
  }
  const template = Option.match(domInsp.template, {
    onNone: () => ({}),
    onSome: (tpl) => ({ template: toTemplateInfo(tpl) }),
  })
  const component = Option.match(domInsp.component, {
    onNone: () => ({}),
    onSome: (cmp) => ({ component: toComponentInfo(cmp) }),
  })
  const ref = Option.match(domInsp.ref, {
    onNone: () => ({}),
    onSome: (r) => ({
      ref: {
        handleId: r.id,
        capture: sanitizeValue(r.capture),
        active: r.isActive(),
      },
    }),
  })
  const toRegionInfo = (reg: {
    readonly id: string
    readonly regionId: string
    readonly element: HTMLElement
    readonly name: string
    readonly getRealState: () => "Loading" | "Ready" | "Failed"
    readonly getOverride: () => "live" | "loading" | "error"
  }) => {
    const hidden = reg.element.getClientRects().length === 0
    return {
      handleId: reg.id,
      regionId: reg.regionId,
      name: reg.name,
      realState: reg.getRealState(),
      override: reg.getOverride(),
      ...(hidden ? { hidden: true } : {}),
    }
  }
  const region = Option.match(domInsp.region, {
    onNone: () => ({}),
    onSome: (reg) => ({ region: toRegionInfo(reg) }),
  })
  const regions = domInsp.regions.length > 0
    ? { regions: domInsp.regions.map(toRegionInfo) }
    : {}
  const screen = Option.match(domInsp.screen, {
    onNone: () => ({}),
    onSome: (scr) => ({
      screen: {
        handleId: scr.id,
        routeId: scr.getRouteId(),
        realScreen: scr.getRealScreen(),
        override: scr.getOverride(),
      },
    }),
  })

  // Build outer-to-inner ancestor tree matching 11-popout-element-xray.png
  const ancestors: Array<PickedAncestor> = domInsp.ancestors.map((anc) =>
    Match.valueTags(anc, {
      Template: ({ handle, regions: ownRegs }): PickedAncestor => {
        const matchedLevel = snapshot.levels.find((l) => l.routeId === handle.routeId)
        const src = matchedLevel ? buildSourceForLevel(matchedLevel) : undefined
        const rk = src ? parseReadableKey(src.key) : undefined
        const hint = rk
          ? [rk.name, ...rk.chips.slice(0, 1)].join(" · ")
          : undefined
        const kind: "layout" | "page" | "template" = matchedLevel
          ? matchedLevel.kind
          : "template"
        const ownsScreen = screenRouteId !== null && handle.routeId === screenRouteId
        return {
          id: handle.id,
          kind,
          label: handle.routeId,
          ...(hint !== undefined ? { hint } : {}),
          ownsScreen,
          ...(src !== undefined ? { source: src } : {}),
          template: toTemplateInfo(handle),
          regions: ownRegs.map(toRegionInfo),
        }
      },
      Region: ({ handle }): PickedAncestor => ({
        id: handle.id,
        kind: "stream",
        label: handle.name,
        hint: handle.getRealState(),
        ownsScreen: false,
        regions: [toRegionInfo(handle)],
      }),
      Component: ({ handle }): PickedAncestor => {
        const cmpInfo = toComponentInfo(handle)
        const propKeys = typeof cmpInfo.props === "object" && cmpInfo.props !== null && !Array.isArray(cmpInfo.props)
          ? Object.keys(cmpInfo.props as Record<string, unknown>).slice(0, 2).map((k) => `prop.${k}`)
          : []
        const followKeys = Object.keys(cmpInfo.follows).slice(0, 2).map((k) => `ref.${k}`)
        const hintParts = [...propKeys, ...followKeys]
        return {
          id: handle.id,
          kind: "component",
          label: "component",
          ...(hintParts.length > 0 ? { hint: hintParts.join(", ") } : {}),
          ownsScreen: false,
          component: cmpInfo,
          regions: [],
        }
      },
    }),
  )

  return {
    selector: describeElement(target),
    tagName: target.tagName.toLowerCase(),
    routeId: level.routeId,
    levelKind: level.kind,
    key: level.key,
    guarded: level.guarded,
    serviceKeys: [...level.serviceKeys],
    ...(cacheEntry ? { stale: cacheEntry.stale, freshLeftMillis: cacheEntry.freshLeftMillis } : {}),
    builtFrom: cacheEntry ? [...cacheEntry.builtFrom] : [],
    dependents: cacheEntry ? [...cacheEntry.dependents] : [],
    ...(lastLoad ? {
      lastLoadMillis: Math.round(lastLoad.millis),
      lastLoadOrigin: lastLoad.origin ?? "client",
      lastLoadSeq: lastLoad.seq,
      ...(blockedCommit !== undefined ? { blockedCommit } : {}),
    } : {}),
    ...template,
    ...component,
    ...ref,
    ...region,
    ...regions,
    ...screen,
    ...(ancestors.length > 0 ? { ancestors } : {}),
  }
}

export interface PickerOptions {
  readonly document: Document
  readonly root: Element
  readonly getSnapshot: () => RouterInspectionSnapshot | null
  readonly getEvents: () => ReadonlyArray<RouterEvent>
  readonly onPick: (info: PickedElementInfo, element: Element) => void
  readonly onCancel: () => void
}

/**
 * Interactive Router-aware Element Picker overlay on the app page:
 * hover highlights any element under `root` with a floating tooltip showing its route,
 * layout/page role, cache key, freshness, and load duration; click captures `PickedElementInfo`;
 * Escape cancels. Completely cleaned up when its Scope closes.
 */
export const start = (options: PickerOptions): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const { document, root } = options
      const host = document.createElement("div")
      host.setAttribute("data-effect-router-picker", "")
      const shadow = host.attachShadow({ mode: "open" })
      const style = document.createElement("style")
      style.textContent = `
        :host { all: initial; }
        .box { position: fixed; pointer-events: none; z-index: 2147483644; border: 2px solid #8AB4FF; background: rgba(138,180,255,.12); border-radius: 4px; display: none; transition: all .05s ease-out; }
        .tip { position: fixed; pointer-events: none; z-index: 2147483645; padding: 6px 10px; border-radius: 7px; background: #15171C; border: 1px solid #343947; color: #E8E9ED;
          font: 11px/1.35 "JetBrains Mono", ui-monospace, monospace; box-shadow: 0 8px 24px rgba(0,0,0,.55); display: none; max-width: 380px; }
        .tip .r { color: #8AB4FF; font-weight: 600; }
        .tip .k { color: #9CA1AF; }
        .tip .m { color: #F2C14E; }
        .tip .s { color: #7FD3A0; }
      `
      const box = document.createElement("div")
      box.className = "box"
      const tip = document.createElement("div")
      tip.className = "tip"
      shadow.append(style, box, tip)
      document.body.append(host)

      const prevCursor = document.body.style.cursor
      document.body.style.cursor = "crosshair"

      let hoveredInfo: PickedElementInfo | null = null
      let hoveredElement: Element | null = null

      const onMove = (e: PointerEvent) => {
        const target = document.elementFromPoint(e.clientX, e.clientY)
        if (!target || target.closest("[data-effect-router-devtools]") || !root.contains(target)) {
          box.style.display = "none"
          tip.style.display = "none"
          hoveredInfo = null
          hoveredElement = null
          return
        }
        const info = resolveElement(root, target, options.getSnapshot(), options.getEvents())
        hoveredInfo = info
        hoveredElement = target
        const rect = target.getBoundingClientRect()
        box.style.display = "block"
        box.style.left = `${rect.left}px`
        box.style.top = `${rect.top}px`
        box.style.width = `${rect.width}px`
        box.style.height = `${rect.height}px`

        if (info) {
          tip.style.display = "block"
          const left = Math.min(window.innerWidth - 360, Math.max(8, rect.left))
          const top = rect.top > 54 ? rect.top - 48 : rect.bottom + 8
          tip.style.left = `${left}px`
          tip.style.top = `${top}px`
          const timing = info.lastLoadMillis !== undefined
            ? ` · ${info.lastLoadMillis}ms (${info.lastLoadOrigin === "server" ? "SSR" : "client"})`
            : ""
          const fresh = info.stale === true ? " · stale" : info.stale === false ? " · fresh" : ""
          tip.replaceChildren()
          const line1 = document.createElement("div")
          const r = document.createElement("span")
          r.className = "r"
          r.textContent = `${info.routeId} (${info.levelKind})`
          const m = document.createElement("span")
          m.className = info.lastLoadOrigin === "server" ? "s" : "m"
          m.textContent = timing + fresh
          line1.append(r, m)
          const line2 = document.createElement("div")
          line2.className = "k"
          line2.textContent = `${info.selector} · ${info.key}`
          tip.append(line1, line2)
        } else {
          tip.style.display = "none"
        }
      }

      const onClick = (e: MouseEvent) => {
        const target = e.target as Element | null
        if (target?.closest("[data-effect-router-devtools]")) return
        e.preventDefault()
        e.stopPropagation()
        if (hoveredInfo && hoveredElement) options.onPick(hoveredInfo, hoveredElement)
        else options.onCancel()
      }

      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault()
          options.onCancel()
        }
      }

      document.addEventListener("pointermove", onMove, true)
      document.addEventListener("click", onClick, true)
      document.addEventListener("keydown", onKey, true)

      return { host, prevCursor, onMove, onClick, onKey }
    }),
    ({ host, prevCursor, onMove, onClick, onKey }) =>
      Effect.sync(() => {
        options.document.removeEventListener("pointermove", onMove, true)
        options.document.removeEventListener("click", onClick, true)
        options.document.removeEventListener("keydown", onKey, true)
        options.document.body.style.cursor = prevCursor
        host.remove()
      }),
  ).pipe(Effect.asVoid)
