import { noopTransport, Transport } from "@adeptus/devtools"
import { Boolean as Bool, Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { OrbitLive } from "./live"
import { icon, utc, type Icon } from "./graphics"
import { watchNavigations } from "./timing/browser"
import { cacheLab, monitor, operations, regions, shell, streaming } from "./routes"

const connect = Page.ref<HTMLDivElement>()(() =>
  Effect.gen(function* () {
    const live = yield* OrbitLive
    // Choose once per mount. The production build keeps only the inert hooks.
    const observers = import.meta.env.DEV && (yield* Transport.observe(shell.id, { sse: "sse", ws: "websocket" }))
    yield* live.connect(observers || { sse: noopTransport, ws: noopTransport })
  }),
)
const LiveIndicator = Page.component(
  {
    name: "LiveIndicator",
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ link: live.link }),
  },
  (props: { href: string }, _, ui, { link }) =>
    ui.el(
      "a",
      {
        class: "connection",
        href: props.href,
        "data-router-link": "connections",
        "data-state": link.sse,
        title: "View SSE and WebSocket connections",
      },
      ui.el("span", { class: "orb-led" }),
      ui.el("span", {}, { online: "Live", paused: "Paused", connecting: "Connecting", offline: "Offline" }[link.sse]),
      ui.el(
        "time",
        {},
        Bool.match(link.sequence > 0, { onTrue: () => utc(link.sequence * 1000), onFalse: () => "--:--:--" }),
        " UTC",
      ),
    ),
)

export const shellView = Page.template(shell, (page, ui) => {
  const home = page.href(monitor)
  const ops = page.href(operations)
  const tab = (id: string, href: string, symbol: Icon, text: string) =>
    ui.el(
      "a",
      {
        href,
        "data-router-link": id,
        "aria-current":
          page.under.routeId === id || (id === streaming.id && page.under.routeId === regions.id) ? "page" : undefined,
      },
      icon(ui, symbol, 16),
      text,
    )
  return ui.el(
    "div",
    { class: "orbit", ref: connect() },
    ui.el(
      "header",
      { class: "topbar", ref: watchNavigations() },
      ui.el(
        "div",
        { class: "wrap topbar-inner" },
        ui.el(
          "a",
          { class: "logotype", href: home, "data-router-link": "home" },
          ui.el("img", { src: "/orbit.svg", alt: "", width: 38, height: 38 }),
          "Orbit",
        ),
        ui.el(
          "nav",
          { "aria-label": "Main" },
          tab(monitor.id, home, "monitor", "Monitor"),
          tab(operations.id, ops, "waves", "Operations"),
          tab(streaming.id, page.href(streaming), "streams", "Streaming"),
          tab(cacheLab.id, page.href(cacheLab), "db", "HTTP cache"),
        ),
        LiveIndicator(ui, { href: ops }),
      ),
    ),
    ui.el("main", { class: "wrap", "data-router-outlet": "" }),
    ui.el(
      "footer",
      { class: "wrap orbit-foot" },
      ui.el("span", {}, "Orbit · Mission simulator"),
      ui.el("a", { href: ops, "data-router-link": "diagnostics" }, "Connection status ", icon(ui, "arrow", 14)),
    ),
  )
})
export const heading = (ui: Page.TemplateUI, title: string, caption: string) =>
  ui.el(
    "div",
    { class: "orb-heading" },
    ui.el("div", {}, ui.el("h1", { tabindex: -1, "data-router-focus": "" }, title), ui.el("p", {}, caption)),
  )
