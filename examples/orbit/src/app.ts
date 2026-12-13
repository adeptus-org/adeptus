import { Motion, Page, WebRouter, type ViewTools } from "@adeptus/core/web"
import { monitorView } from "./monitor"
import { operationsView } from "./operations"
import { OrbitRouter, cacheLab, monitor, operations, regions, shell, streaming } from "./routes"
import { shellView } from "./shell"
import { streamingView } from "./streaming"

const regionsView = Page.lazy(() => import("./region-page").then((page) => page.regionsView))
const cacheView = Page.lazy(() => import("./cache-page").then((page) => page.cacheView))
const transitions = {
  enter: Motion.slideIn({ from: "bottom", distance: "8px", duration: 220 }),
  exit: Motion.fadeOut({ duration: 100 }),
}
const loading = Page.screen<ViewTools>((_, ui) =>
  ui.el(
    "div",
    { class: "orbit-start", role: "status" },
    ui.el("img", { src: "/orbit.svg", alt: "", width: 42, height: 42 }),
    "Conectando con la estación…",
  ),
)
const fallback = Page.screen((page, ui) =>
  ui.el(
    "div",
    { class: "card fallback" },
    ui.el("h1", {}, "Ruta no disponible"),
    ui.el("a", { class: "orb-btn", href: page.href(monitor) }, "Volver al monitor"),
  ),
)

export const app = WebRouter.define({
  router: OrbitRouter,
  pages: {
    "orbit-shell": { views: { ready: shellView }, head: Page.head(shell, () => ({ title: "Órbita" })) },
    monitor: {
      views: { ready: monitorView },
      transitions,
      head: Page.head(monitor, () => ({ title: "Monitor · Órbita" })),
    },
    operations: {
      views: { ready: operationsView },
      transitions,
      head: Page.head(operations, () => ({ title: "Operaciones · Órbita" })),
    },
    streaming: {
      views: { ready: streamingView },
      transitions,
      head: Page.head(streaming, () => ({ title: "Streaming · Órbita" })),
    },
    regions: {
      views: { ready: regionsView },
      transitions,
      head: Page.head(regions, () => ({ title: "Regiones · Órbita" })),
    },
    cache: {
      views: { ready: cacheView },
      transitions,
      head: Page.head(cacheLab, () => ({ title: "Caché HTTP · Órbita" })),
    },
  },
  screens: { loading, notFound: fallback, error: fallback },
})
