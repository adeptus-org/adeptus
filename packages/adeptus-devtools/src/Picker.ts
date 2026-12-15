/**
 * The element picker: an overlay on the app's page that tells which route, data and
 * mounts are behind the element under the pointer.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Array as Arr, Boolean as Bool, Effect, Match, Option, Predicate, type Scope } from "effect"
import type { Inspector, Journal } from "@adeptus/core"
import { Inspect } from "@adeptus/core/renderer/template"
import { parseReadableKey } from "./TraceLabels"
import type { PickedAncestor, PickedElementInfo, PickedLevelSource } from "./ChannelProtocol"

type RouterEvent = Journal.RouterEvent
type RouterInspectionSnapshot = Inspector.RouterInspectionSnapshot
type Inspection = Inspect.Inspection
type RegionHandle = Inspect.RegionHandle
type ResolvedDomInspection = Inspect.ResolvedDomInspection
const { sanitizeValue } = Inspect

/** Compact readable CSS-like descriptor for an element: `h1.title` or `section#hero`. */
const describeElement = (el: Element): string => {
  const tag = el.tagName.toLowerCase()
  const id = Bool.match(el.id.length > 0, { onTrue: () => `#${el.id}`, onFalse: () => "" })
  const cls = Array.from(el.classList)
    .slice(0, 2)
    .map((name) => `.${name}`)
    .join("")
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
    depth += Number(parent !== root && parent?.hasAttribute("data-router-outlet") === true)
    cur = parent
  }
  return depth
}

/**
 * Resolves any DOM element under `root` to its backing route level, cache entry, and latest load event.
 *
 * Returns `null` without a snapshot or when `target` is not under `root`. With an
 * `inspection`, the result also carries the live mounts around the element.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const resolveElement = (
  root: Element,
  target: Element,
  current: RouterInspectionSnapshot | null,
  events: ReadonlyArray<RouterEvent>,
  inspection?: Inspection,
): PickedElementInfo | null =>
  Option.getOrNull(
    Option.gen(function* () {
      const snapshot = yield* Option.filter(Option.fromNullOr(current), () => root.contains(target))
      const depth = outletDepth(root, target)
      const level = yield* Arr.get(snapshot.levels, Math.min(depth, snapshot.levels.length - 1))
      const buildSourceForLevel = (lvl: RouterInspectionSnapshot["levels"][number]): PickedLevelSource => {
        const entry = snapshot.cache.find((c) => c.key === lvl.key)
        const load = events.findLast(
          (e): e is Extract<RouterEvent, { readonly _tag: "LoaderEnded" }> =>
            e._tag === "LoaderEnded" && e.key === lvl.key && e.route === lvl.routeId,
        )
        return {
          routeId: lvl.routeId,
          levelKind: lvl.kind,
          key: lvl.key,
          guarded: lvl.guarded,
          serviceKeys: [...lvl.serviceKeys],
          ...Option.match(Option.fromUndefinedOr(entry), {
            onNone: () => ({}),
            onSome: ({ stale, freshLeftMillis }) => ({ stale, freshLeftMillis }),
          }),
          builtFrom: entry?.builtFrom ?? [],
          dependents: entry?.dependents ?? [],
          ...Option.match(Option.fromUndefinedOr(load), {
            onNone: () => ({}),
            onSome: (last) => ({
              lastLoadMillis: Math.round(last.millis),
              lastLoadOrigin: last.origin ?? "client",
              lastLoadSeq: last.seq,
              blockedCommit: events.findLastIndex((e) => e._tag === "NavigationEnded") > events.lastIndexOf(last),
            }),
          }),
        }
      }

      const domInsp: ResolvedDomInspection = inspection?.inspectElement(root, target) ?? {
        component: Option.none(),
        ref: Option.none(),
        region: Option.none(),
        screen: Option.none(),
        template: Option.none(),
        regions: [],
        ancestors: [],
      }
      const screenRouteId = Option.match(domInsp.screen, { onNone: () => null, onSome: (s) => s.getRouteId() })
      const toTemplateInfo = (tpl: Inspect.TemplateHandle) => ({
        handleId: tpl.id,
        routeId: tpl.routeId,
        data: sanitizeValue(tpl.getData()),
        originalData: sanitizeValue(tpl.getOriginalData()),
        hasDataOverride: tpl.hasDataOverride(),
        params: sanitizeValue(tpl.getParams()),
        search: sanitizeValue(tpl.getSearch()),
      })
      const toComponentInfo = (cmp: Inspect.ComponentHandle) => {
        const rawFollows = cmp.getFollows()
        const follows: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(rawFollows)) {
          follows[k] = sanitizeValue(v)
        }
        return {
          handleId: cmp.id,
          ...(cmp.identity && { identity: cmp.identity }),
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
      const toRegionInfo = (reg: RegionHandle) => {
        const hidden = reg.element.getClientRects().length === 0
        return {
          handleId: reg.id,
          regionId: reg.regionId,
          name: reg.name,
          realState: reg.getRealState(),
          override: reg.getOverride(),
          ...(hidden && { hidden }),
        }
      }
      const region = Option.match(domInsp.region, {
        onNone: () => ({}),
        onSome: (reg) => ({ region: toRegionInfo(reg) }),
      })
      const regions = domInsp.regions.length > 0 && { regions: domInsp.regions.map(toRegionInfo) }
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
            const details = Option.match(Option.fromUndefinedOr(matchedLevel), {
              onNone: () => ({}),
              onSome: (level) => {
                const key = parseReadableKey(level.key)
                return { hint: [key.name, ...key.chips.slice(0, 1)].join(" · "), source: buildSourceForLevel(level) }
              },
            })
            return {
              id: handle.id,
              kind: matchedLevel?.kind ?? "template",
              label: handle.routeId,
              ownsScreen: handle.routeId === screenRouteId,
              ...details,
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
            const propKeys = Option.match(Option.liftPredicate(cmpInfo.props, Predicate.isObject), {
              onNone: () => [],
              onSome: (props) =>
                Object.keys(props)
                  .slice(0, 2)
                  .map((k) => `prop.${k}`),
            })
            const followKeys = Object.keys(cmpInfo.follows)
              .slice(0, 2)
              .map((k) => `ref.${k}`)
            const hintParts = [...propKeys, ...followKeys]
            return {
              id: handle.id,
              kind: "component",
              label: handle.name || describeElement(handle.element),
              ...(hintParts.length > 0 && { hint: hintParts.join(", ") }),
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
        ...buildSourceForLevel(level),
        ...template,
        ...component,
        ...ref,
        ...region,
        ...regions,
        ...screen,
        ...(ancestors.length > 0 && { ancestors }),
      }
    }),
  )

/**
 * What the picker reads as the pointer moves, where it looks, and what it calls when a
 * pick ends.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface PickerOptions {
  readonly inspection?: Inspection
  readonly document: Document
  readonly root: Element
  /** The router's latest snapshot and the events kept of it, read as the pointer moves. */
  readonly snapshot: Effect.Effect<RouterInspectionSnapshot | null>
  readonly events: Effect.Effect<ReadonlyArray<RouterEvent>>
  readonly onPick: (info: PickedElementInfo, element: Element) => void
  readonly onCancel: () => void
}

/**
 * Interactive Router-aware Element Picker overlay on the app page:
 * hover highlights any element under `root` with a floating tooltip showing its route,
 * layout/page role, cache key, freshness, and load duration; click captures `PickedElementInfo`;
 * Escape cancels. Completely cleaned up when its Scope closes.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const start = (options: PickerOptions): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const { document, root } = options
      const host = document.createElement("div")
      host.setAttribute("data-adeptus-picker", "")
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

      const showTip = (info: PickedElementInfo, rect: DOMRect) => {
        tip.style.display = "block"
        const left = Math.min((document.defaultView?.innerWidth ?? 380) - 360, Math.max(8, rect.left))
        const top = Bool.match(rect.top > 54, { onTrue: () => rect.top - 48, onFalse: () => rect.bottom + 8 })
        tip.style.left = `${left}px`
        tip.style.top = `${top}px`
        const origin = Bool.match(info.lastLoadOrigin === "server", {
          onTrue: () => ({ name: "SSR", className: "s" }),
          onFalse: () => ({ name: "client", className: "m" }),
        })
        const timing = Option.match(Option.fromUndefinedOr(info.lastLoadMillis), {
          onNone: () => "",
          onSome: (ms) => ` · ${ms}ms (${origin.name})`,
        })
        const fresh = Match.value(info.stale).pipe(
          Match.when(true, () => " · stale"),
          Match.when(false, () => " · fresh"),
          Match.orElse(() => ""),
        )
        const line1 = document.createElement("div")
        const route = document.createElement("span")
        route.className = "r"
        route.textContent = `${info.routeId} (${info.levelKind})`
        const measurement = document.createElement("span")
        measurement.className = origin.className
        measurement.textContent = timing + fresh
        line1.append(route, measurement)
        const line2 = document.createElement("div")
        line2.className = "k"
        line2.textContent = `${info.selector} · ${info.key}`
        tip.replaceChildren(line1, line2)
      }

      // DOM handlers are where the picker reads what the router knows.
      const read = () => Effect.runSync(Effect.all({ snapshot: options.snapshot, events: options.events }))

      const onMove = (e: PointerEvent) => {
        const target = Option.fromNullOr(document.elementFromPoint(e.clientX, e.clientY)).pipe(
          Option.filter((el) => !el.closest("[data-adeptus-devtools]") && root.contains(el)),
        )
        const preview = Option.match(target, {
          onNone: () => {
            box.style.display = "none"
            return Option.none()
          },
          onSome: (element) => {
            const rect = element.getBoundingClientRect()
            box.style.display = "block"
            box.style.left = `${rect.left}px`
            box.style.top = `${rect.top}px`
            box.style.width = `${rect.width}px`
            box.style.height = `${rect.height}px`
            // Preview only needs the route. Defer copying component props,
            // template data and live subscriptions until the actual pick.
            const { snapshot, events } = read()
            const info = resolveElement(root, element, snapshot, events)
            return Option.map(Option.fromNullOr(info), (info) => showTip(info, rect))
          },
        })
        if (Option.isNone(preview)) tip.style.display = "none"
      }

      const onClick = (e: MouseEvent) => {
        // Click targets work across windows, touch and keyboard activation.
        // A previous pointermove may refer to a completely different node.
        const target = Option.liftPredicate(
          e.target,
          (node): node is Element => node !== null && "nodeType" in node && node.nodeType === 1,
        )
        if (!Option.exists(target, (node) => !!node.closest("[data-adeptus-devtools]"))) {
          e.preventDefault()
          e.stopPropagation()
          const picked = Option.gen(function* () {
            const element = yield* Option.filter(target, (node) => root.contains(node))
            const { snapshot, events } = read()
            const info = yield* Option.fromNullOr(resolveElement(root, element, snapshot, events, options.inspection))
            return { info, element }
          })
          if (Option.isSome(picked)) options.onPick(picked.value.info, picked.value.element)
          else options.onCancel()
        }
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
