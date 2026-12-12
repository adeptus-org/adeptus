import { Effect } from "effect"
import type { Scope } from "effect"
import {
  getComponentRedrawStats,
  listMountedComponents,
  listMountedRegions,
  listMountedTemplates,
  resetAllRedrawStats,
} from "../renderer/template/Inspect"

const OVERLAY_CSS = `
:host { all: initial; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483644; overflow: hidden; }
.box {
  position: fixed; pointer-events: none; box-sizing: border-box;
  border-radius: 6px; border: 1.5px dashed var(--c, #8AB4FF);
  background: transparent; transition: border-color 140ms ease, background-color 220ms ease;
}
.box.heat-warm { border-style: solid; background: rgba(242,193,78,.08); }
.box.heat-hot { border-style: solid; background: rgba(255,122,138,.12); }
.tag {
  position: absolute; top: -1px; left: -1px; transform: translateY(-100%);
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 7px; border-radius: 5px 5px 5px 0;
  background: var(--c, #8AB4FF); color: #0E0F12;
  font: 700 10px/1.2 "JetBrains Mono", ui-monospace, monospace;
  white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.35);
}
.cnt {
  position: absolute; top: 4px; right: 4px;
  padding: 2px 6px; border-radius: 999px;
  background: var(--c, #6FD6E8); color: #0E0F12;
  font: 700 10px/1.1 "JetBrains Mono", ui-monospace, monospace;
  box-shadow: 0 2px 8px rgba(0,0,0,.35);
}
.bar {
  position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%);
  z-index: 2147483645; pointer-events: auto;
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 8px; border-radius: 999px;
  background: rgba(21,23,28,.96); border: 1px solid #343947;
  box-shadow: 0 10px 28px rgba(0,0,0,.55); color: #E8E9ED;
}
.bar button {
  border: 1px solid transparent; background: transparent; color: #9CA1AF;
  padding: 4px 9px; border-radius: 999px; cursor: pointer;
  font: 600 11px/1 Inter, -apple-system, sans-serif;
}
.bar button:hover { color: #E8E9ED; background: #1C1F26; }
.bar button.on { color: #E8E9ED; background: #1C1F26; border-color: #343947; }
.bar .sep { width: 1px; height: 14px; background: #262A33; margin: 0 2px; }
.legend {
  position: fixed; right: 16px; bottom: 60px; z-index: 2147483645; pointer-events: none;
  padding: 6px 10px; border-radius: 8px;
  background: rgba(21,23,28,.92); border: 1px solid #262A33;
  font: 10px/1.3 "JetBrains Mono", monospace; color: #9CA1AF;
}
.grad {
  width: 110px; height: 5px; border-radius: 999px; margin: 4px 0 3px;
  background: linear-gradient(90deg, #6FD6E8, #F2C14E 50%, #FF7A8A);
}
.scale { display: flex; justify-content: space-between; font-size: 9px; color: #666B78; }
`

const heatColor = (perSec: number): { readonly color: string; readonly cls: string } => {
  if (perSec >= 20) return { color: "#FF7A8A", cls: "box heat-hot" }
  if (perSec >= 5) return { color: "#F2C14E", cls: "box heat-warm" }
  return { color: "#6FD6E8", cls: "box" }
}

/**
 * In-App X-Ray Overlay + Redraw Heatmap (Screen 17).
 * Paints live outlines over mounted route templates (layout/page), `ui.stream` regions,
 * and `Page.component` redraw counters directly on the app viewport, inside a scoped ShadowRoot.
 */
export const start = (options: {
  readonly document: Document
  readonly onClose?: () => void
}): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const { document } = options
      const view = document.defaultView
      const host = document.createElement("div")
      host.setAttribute("data-effect-router-xray", "")
      const shadow = host.attachShadow({ mode: "open" })
      const style = document.createElement("style")
      style.textContent = OVERLAY_CSS
      const layer = document.createElement("div")
      layer.className = "layer"
      const bar = document.createElement("div")
      bar.className = "bar"
      const legend = document.createElement("div")
      legend.className = "legend"
      legend.innerHTML = `<div>redraws / second</div><div class="grad"></div><div class="scale"><span>1</span><span>10</span><span>60+</span></div>`

      let showLayers = true
      let showRedraws = true
      let showStreams = true

      const makeBtn = (label: string, initial: boolean, onClick: (btn: HTMLButtonElement) => void) => {
        const b = document.createElement("button")
        b.type = "button"
        b.textContent = label
        if (initial) b.classList.add("on")
        b.addEventListener("click", () => onClick(b))
        return b
      }

      bar.append(
        makeBtn("Layers", true, (b) => { showLayers = !showLayers; b.classList.toggle("on", showLayers) }),
        makeBtn("Redraws", true, (b) => { showRedraws = !showRedraws; b.classList.toggle("on", showRedraws) }),
        makeBtn("Streams", true, (b) => { showStreams = !showStreams; b.classList.toggle("on", showStreams) }),
      )
      const sep = document.createElement("span")
      sep.className = "sep"
      bar.append(
        sep,
        makeBtn("Reset counts", false, () => { resetAllRedrawStats() }),
        makeBtn("Close", false, () => { options.onClose?.() }),
      )

      shadow.append(style, layer, legend, bar)
      document.body.append(host)

      const paintBox = (rect: DOMRect, color: string, cls: string, label: string, countText?: string) => {
        if (rect.width < 4 || rect.height < 4) return
        const el = document.createElement("div")
        el.className = cls
        el.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;--c:${color}`
        if (label) {
          const tag = document.createElement("span")
          tag.className = "tag"
          tag.textContent = label
          el.append(tag)
        }
        if (countText) {
          const cnt = document.createElement("span")
          cnt.className = "cnt"
          cnt.textContent = countText
          el.append(cnt)
        }
        layer.append(el)
      }

      let raf = 0
      const render = () => {
        layer.replaceChildren()
        if (showLayers) {
          for (const tpl of listMountedTemplates()) {
            const isLayout = tpl.element.querySelector("[data-router-outlet]") !== null
            paintBox(
              tpl.element.getBoundingClientRect(),
              isLayout ? "#8AB4FF" : "#5EC4B6",
              "box",
              `${isLayout ? "layout" : "page"} ${tpl.routeId}`,
            )
          }
        }
        if (showStreams) {
          for (const reg of listMountedRegions()) {
            const st = reg.getOverride() !== "live" ? `override:${reg.getOverride()}` : reg.getRealState()
            paintBox(
              reg.element.getBoundingClientRect(),
              "#6FD6E8",
              "box",
              `ui.stream ${reg.name} · ${st}`,
            )
          }
        }
        if (showRedraws) {
          for (const cmp of listMountedComponents()) {
            const stats = getComponentRedrawStats(cmp.element)
            if (stats.total === 0) continue
            const follows = Object.keys(cmp.getFollows())
            const heat = heatColor(stats.perSecond)
            const label = follows.length > 0 ? `follows: ${follows.slice(0, 2).join(", ")}` : ""
            const badge = stats.perSecond >= 2 ? `×${stats.perSecond}/s` : `×${stats.total}`
            paintBox(cmp.element.getBoundingClientRect(), heat.color, heat.cls, label, badge)
          }
        }
        raf = view ? view.requestAnimationFrame(render) : 0
      }

      render()
      return { host, stop: () => { if (raf && view) view.cancelAnimationFrame(raf) } }
    }),
    ({ host, stop }) =>
      Effect.sync(() => {
        stop()
        host.remove()
      }),
  ).pipe(Effect.asVoid)
