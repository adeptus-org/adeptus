import { Boolean as Bool, Effect, Match, Option } from "effect"
import { constVoid } from "effect/Function"
import type { HighlightStatus, PickedAncestor } from "./ChannelProtocol"

const css = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483643; contain: strict;
    pointer-events: none; overflow: hidden; --accent: #8ab4ff; --wash: rgba(138,180,255,.10); }
  :host([data-preview="true"]) { --accent: #67d9ea; --wash: rgba(103,217,234,.10); }
  .box, .tip { position: absolute; pointer-events: none; box-sizing: border-box; border-radius: 7px; }
  .box { background: var(--wash); box-shadow: inset 0 0 0 2px var(--accent); }
  .tip { display: flex; align-items: center; gap: 10px; left: 8px; height: 34px; padding: 0 11px;
    width: max-content; max-width: calc(100% - 16px); overflow: hidden; white-space: nowrap;
    transform: translateX(clamp(0px, calc(var(--x) - 8px), calc(100vw - 100% - 16px)));
    font: 12px/1.25 "JetBrains Mono", ui-monospace, monospace; color: #e8e9ed;
    background: #15171c; border: 1px solid #343947; box-shadow: 0 4px 12px #0003; }
  .tip svg, .tip strong { color: var(--accent); }
  .tip svg { flex: none; }
  .tip strong, .tip span { overflow: hidden; text-overflow: ellipsis; }
  .tip span:empty, [hidden] { display: none; }
  .tip small { font: inherit; color: #a4adbd; border-left: 1px solid #343947; padding-left: 10px; }
`

const clips = new Set(["auto", "scroll", "hidden", "clip"])

// Scroll containers can conceal a node whose coordinates are still inside the window.
const bounds = (view: Window, element: Element, rect: DOMRect, availableHeight: number) => {
  let left = 0,
    top = 0,
    right = view.innerWidth,
    bottom = availableHeight
  for (
    let parent = element.parentElement;
    parent && parent !== element.ownerDocument.body;
    parent = parent.parentElement
  ) {
    const style = view.getComputedStyle(parent)
    const x = clips.has(style.overflowX)
    const y = clips.has(style.overflowY)
    const area = Option.map(
      Option.liftPredicate(parent, () => x || y),
      (el) => el.getBoundingClientRect(),
    )
    const horizontal = Option.getOrUndefined(Option.filter(area, () => x))
    const vertical = Option.getOrUndefined(Option.filter(area, () => y))
    left = Math.max(left, horizontal?.left ?? left)
    right = Math.min(right, horizontal?.right ?? right)
    top = Math.max(top, vertical?.top ?? top)
    bottom = Math.min(bottom, vertical?.bottom ?? bottom)
  }
  const status: HighlightStatus = Match.value(rect).pipe(
    Match.when(
      (r) => r.width <= 0 || r.height <= 0 || element.checkVisibility?.({ visibilityProperty: true }) === false,
      () => "unavailable" as const,
    ),
    Match.when(
      (r) => r.bottom <= top,
      () => "above" as const,
    ),
    Match.when(
      (r) => r.top >= bottom,
      () => "below" as const,
    ),
    Match.when(
      (r) => r.right <= left || r.left >= right || left >= right || top >= bottom,
      () => "outside" as const,
    ),
    Match.orElse(() => "visible" as const),
  )
  return {
    status,
    left: Math.max(left, rect.left),
    top: Math.max(top, rect.top),
    right: Math.min(right, rect.right),
    bottom: Math.min(bottom, rect.bottom),
  }
}

type Resolve = () => Element | undefined
type Report = (handleId: string, status: HighlightStatus) => void

const mount = (document: Document, view: Window & typeof globalThis, report: Report) => {
  const host = document.createElement("div")
  host.setAttribute("data-effect-router-highlight", "")
  host.setAttribute("aria-hidden", "true")
  host.style.pointerEvents = "none"
  const shadow = host.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent = css
  const box = document.createElement("div")
  box.className = "box"
  const tip = document.createElement("div")
  tip.className = "tip"
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  icon.setAttribute("viewBox", "0 0 24 24")
  icon.setAttribute("width", "15")
  icon.setAttribute("height", "15")
  icon.setAttribute("fill", "none")
  icon.setAttribute("stroke", "currentColor")
  icon.setAttribute("stroke-width", "1.8")
  const path = document.createElementNS(icon.namespaceURI, "path")
  icon.append(path)
  const name = document.createElement("strong")
  const identity = document.createElement("span")
  const size = document.createElement("small")
  tip.append(icon, name, identity, size)
  shadow.append(style, box, tip)
  document.body.append(host)

  let resolve: Resolve = () => undefined
  let handleId = ""
  let observed: Element | undefined
  let last: HighlightStatus | undefined
  let frame: number | undefined
  const panel = document.querySelector("[data-effect-router-devtools]")?.shadowRoot
  const drawer = () => panel?.querySelector(".sheet.open:not(.popout)")
  const availableHeight = () => {
    const rect = drawer()?.getBoundingClientRect()
    return Option.match(
      Option.filter(Option.fromNullishOr(rect), (r) => r.height > 0),
      {
        onNone: () => view.innerHeight,
        onSome: (r) => Math.max(0, Math.min(view.innerHeight, r.top)),
      },
    )
  }
  const target = () =>
    Option.filter(Option.fromNullishOr(resolve()), (el) => el.isConnected && el.ownerDocument === document)
  const draw = (element: Element, height: number): HighlightStatus => {
    const rect = element.getBoundingClientRect()
    const { status, top, left, right, bottom } = bounds(view, element, rect, height)
    Bool.match(status === "visible", {
      onFalse: constVoid,
      onTrue: () => {
        box.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`
        size.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`
        const y = Bool.match(top >= 50, { onTrue: () => top - 42, onFalse: () => bottom + 8 })
        tip.style.cssText = `--x:${left}px;top:${Math.max(0, Math.min(height - 42, y))}px`
      },
    })
    return status
  }
  const update = () => {
    const current = target()
    const next = Option.getOrUndefined(current)
    Bool.match(observed !== next, {
      onFalse: constVoid,
      onTrue: () => {
        for (const el of Option.toArray(Option.fromUndefinedOr(observed))) resize.unobserve(el)
        observed = next
        for (const el of Option.toArray(current)) resize.observe(el)
      },
    })
    const height = availableHeight()
    const status = Option.match(current, { onSome: (el) => draw(el, height), onNone: () => "unavailable" as const })
    tip.hidden = status !== "visible" || height < 34
    Bool.match(status !== last, {
      onFalse: constVoid,
      onTrue: () => {
        last = status
        box.hidden = status !== "visible"
        report(handleId, status)
      },
    })
  }

  // Resolve the handle afresh once per dirty frame. A redraw can replace its
  // root, or move it without resizing it. Our own drawing stays in the shadow.
  const schedule = () => {
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined
      update()
    })
  }
  const resize = new view.ResizeObserver(schedule)
  resize.observe(document.documentElement)
  // The dock lives in another shadow root. Observe its shell, never the
  // timeline inside it, whose live rows change even while the app is idle.
  const drawerSize = new view.ResizeObserver(schedule)
  const watchDrawer = () => {
    drawerChanges.disconnect()
    drawerSize.disconnect()
    for (const surface of Option.toArray(Option.fromNullishOr(panel))) {
      const root = surface.querySelector(".root") ?? surface
      drawerChanges.observe(root, { childList: true })
      for (const child of root.children) {
        drawerChanges.observe(child, { attributes: true, attributeFilter: ["class", "style"] })
      }
      for (const sheet of Option.toArray(Option.fromNullishOr(drawer()))) drawerSize.observe(sheet)
    }
  }
  const drawerChanges = new view.MutationObserver((records) => {
    Bool.match(
      records.some((record) => record.attributeName !== "style"),
      { onTrue: watchDrawer, onFalse: constVoid },
    )
    schedule()
  })
  watchDrawer()
  const onDrawerAnimation = (event: Event) =>
    Bool.match(event.target === drawer(), { onTrue: schedule, onFalse: constVoid })
  panel?.addEventListener("animationend", onDrawerAnimation)
  const mutations = new view.MutationObserver((records) =>
    Bool.match(
      records.some((record) => record.target !== host),
      { onTrue: schedule, onFalse: constVoid },
    ),
  )
  mutations.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  const events = ["scroll", "resize", "load", "transitionend", "animationend"] as const
  for (const type of events) view.addEventListener(type, schedule, true)

  return {
    show: (ancestor: PickedAncestor, preview: boolean, lookup: Resolve) => {
      const { id, label, component } = ancestor
      // A different inspector may have requested the same handle.
      last = undefined
      resolve = lookup
      handleId = id
      host.dataset.handleId = id
      host.dataset.preview = String(preview)
      name.textContent = label
      identity.textContent = Option.match(Option.fromUndefinedOr(component?.identity), {
        onNone: () => "",
        onSome: ({ kind, value }) =>
          Bool.match(kind === "key", {
            onTrue: () => `key ${JSON.stringify(value)}`,
            onFalse: () => `position ${value}`,
          }),
      })
      path.setAttribute(
        "d",
        Bool.match(preview, {
          onTrue: () => "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0",
          onFalse: () => "M12 2v5M12 17v5M2 12h5M17 12h5M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0",
        }),
      )
      update()
    },
    scrollIntoView: () => {
      for (const el of Option.toArray(target())) {
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" })
        // Native centering includes the area behind the fixed bottom drawer.
        const height = availableHeight()
        Bool.match(height < view.innerHeight, {
          onFalse: constVoid,
          onTrue: () => {
            const rect = el.getBoundingClientRect()
            view.scrollBy({ top: rect.top + (rect.height - height) / 2, behavior: "instant" })
          },
        })
      }
      schedule()
    },
    clear: () => {
      mutations.disconnect()
      drawerChanges.disconnect()
      drawerSize.disconnect()
      panel?.removeEventListener("animationend", onDrawerAnimation)
      resize.disconnect()
      for (const type of events) view.removeEventListener(type, schedule, true)
      for (const id of Option.toArray(Option.fromUndefinedOr(frame))) view.cancelAnimationFrame(id)
      host.remove()
    },
  }
}

/** Only an active highlight owns DOM nodes, observers or a scheduled frame. */
export const make = Effect.fnUntraced(function* (document: Document, report: Report) {
  let overlay: ReturnType<typeof mount> | undefined
  const clear = () => {
    overlay?.clear()
    overlay = undefined
  }
  yield* Effect.addFinalizer(() => Effect.sync(clear))
  return {
    show: (ancestor: PickedAncestor, preview: boolean, resolve: Resolve) =>
      Option.match(Option.fromNullOr(document.defaultView), {
        onNone: () => report(ancestor.id, "unavailable"),
        onSome: (view) => {
          overlay ??= mount(document, view, report)
          overlay.show(ancestor, preview, resolve)
        },
      }),
    clear,
    scrollIntoView: () => overlay?.scrollIntoView(),
  }
})
