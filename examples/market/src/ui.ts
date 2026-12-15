import { Effect, type Option } from "effect"
import { LinkStatus } from "@adeptus/core"
import { Page } from "@adeptus/core/web"

export const usd = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6, minimumFractionDigits: 2 })
export const units = new Intl.NumberFormat("en-US", { maximumFractionDigits: 5 })
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

export function utc(time: string) {
  const timestamp = Date.parse(time)
  return Number.isFinite(timestamp) ? clock.format(timestamp) : time
}

export type ElementBuilder = Page.TemplateUI["el"]

const linkFeedbackRef = Page.ref<HTMLSpanElement, { readonly href: string; readonly key: string }>()(
  (node, { href, key }, tools, signal) =>
    Effect.sync(() => {
      tools.linkState(
        href,
        (state) => {
          node.dataset.state = state._tag
          node.textContent = LinkStatus.match(state, {
            Idle: () => "",
            Loading: () => "Loading…",
            Failed: ({ message }) => `${message} Open the link again to retry.`,
          })
        },
        { key, until: signal },
      )
    }),
)

export function marketLink(el: ElementBuilder, href: string, label: string, key: string, className: string) {
  const id = `feedback-${key}`
  return el(
    "div",
    { class: "route-link" },
    el("a", { href, class: className, "data-router-link": key, "aria-describedby": id }, label),
    el("span", {
      id,
      class: "link-feedback",
      role: "status",
      "data-testid": "link-feedback",
      ref: linkFeedbackRef({ href, key }),
    }),
  )
}

export function marketHeading(el: ElementBuilder, text: string) {
  return el("h1", { class: "view-title", tabindex: -1, "data-router-focus": "" }, text)
}

/** Why a market page could not be drawn, with a way back to the catalog. */
export const errorView = (
  ui: Page.TemplateUI,
  error: { readonly message: string },
  retry: Option.Option<() => void>,
  catalog: string,
) =>
  ui.el(
    "section",
    { class: "panel message", "data-testid": "route-error", role: "alert" },
    marketHeading(ui.el, "Market unavailable"),
    ui.el("p", {}, error.message),
    ui.option(retry, (again) => ui.el("button", { type: "button", on: { click: () => again() } }, "Retry")),
    marketLink(ui.el, catalog, "← All markets", "markets", "back"),
  )

export const loadingView = (ui: Page.TemplateUI) =>
  ui.el("p", { class: "panel message", role: "status" }, "Loading market data…")

export const notFoundView = (ui: Page.TemplateUI, catalog: string) =>
  ui.el(
    "section",
    { class: "panel message" },
    marketHeading(ui.el, "Page not found"),
    marketLink(ui.el, catalog, "← All markets", "markets", "back"),
  )
