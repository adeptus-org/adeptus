import { Effect } from "effect"
import { LinkStatus } from "@adeptus/core"
import type { ErrorViewProps, ViewTools } from "@adeptus/core/web"
import { Page } from "@adeptus/core/web"
import type { MarketError } from "./market"
import { catalog } from "./routes"

export const usd = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 6, minimumFractionDigits: 2 })
export const units = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 5 })
const clock = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })

export function utc(time: string) {
  const timestamp = Date.parse(time)
  return Number.isFinite(timestamp) ? clock.format(timestamp) : time
}

export type ElementBuilder = Page.TemplateUI["el"]

const linkFeedbackRef = Page.ref<HTMLSpanElement, { readonly href: string; readonly key: string }>()(
  (node, { href, key }, tools, signal) =>
    Effect.sync(() => {
      tools.linkState(href, state => {
        node.dataset.state = state._tag
        node.textContent = LinkStatus.match(state, {
          Idle: () => "",
          Loading: () => "Cargando…",
          Failed: ({ message }) => `${message} Vuelve a abrir el enlace para reintentar.`,
        })
      }, { key, until: signal })
    }),
)

export function marketLink(el: ElementBuilder, href: string, label: string, key: string, className: string) {
  const id = `feedback-${key}`
  return el("div", { class: "route-link" },
    el("a", { href, class: className, "data-router-link": key, "aria-describedby": id }, label),
    el("span", {
      id, class: "link-feedback", role: "status", "data-testid": "link-feedback",
      ref: linkFeedbackRef({ href, key }),
    }),
  )
}

export function marketHeading(el: ElementBuilder, text: string) {
  return el("h1", { class: "view-title", tabindex: -1, "data-router-focus": "" }, text)
}

export const errorView = Page.screen<ErrorViewProps<MarketError>>((page, { el, option }) =>
  el("section", { class: "panel message", "data-testid": "route-error", role: "alert" },
    marketHeading(el, "Mercado no disponible"),
    el("p", {}, page.error.message),
    option(page.retry, (retry) => el("button", { type: "button", on: { click: () => retry() } }, "Reintentar")),
    marketLink(el, page.href(catalog), "← Todos los mercados", "mercados", "back")))

export const loadingView = Page.screen<ViewTools>((_, { el }) =>
  el("p", { class: "panel message", role: "status" }, "Cargando datos del mercado…"))

export const notFoundView = Page.screen<ViewTools>((page, { el }) =>
  el("section", { class: "panel message" }, marketHeading(el, "Página no encontrada"),
    marketLink(el, page.href(catalog), "← Todos los mercados", "mercados", "back")))
