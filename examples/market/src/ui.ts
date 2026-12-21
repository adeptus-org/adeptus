import type { Option } from "effect"
import { LinkStatus } from "@adeptus/core"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"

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

interface LinkFeedbackProps {
  readonly id: string
  readonly href: string
  /** The link's own `data-router-link`, which tells apart two links to one address. */
  readonly link: string
}

/** What the last navigation from one link says: nothing, that it is loading, or why it failed. */
const LinkFeedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }, { href, link }: LinkFeedbackProps) => ({ state: status.link(href, { key: link }) }),
  },
  ({ id }: LinkFeedbackProps, _, { el }, { state }) =>
    el(
      "span",
      { id, class: "link-feedback", role: "status", "data-testid": "link-feedback", "data-state": state._tag },
      LinkStatus.match(state, {
        Idle: () => "",
        Loading: () => "Loading…",
        Failed: ({ message }) => `${message} Open the link again to retry.`,
      }),
    ),
)

export function marketLink(ui: Page.TemplateUI, href: string, label: string, key: string, className: string) {
  const id = `feedback-${key}`
  return ui.el(
    "div",
    { class: "route-link" },
    ui.el("a", { href, class: className, "data-router-link": key, "aria-describedby": id }, label),
    LinkFeedback(ui, { id, href, link: key }),
  )
}

export function marketHeading(el: ElementBuilder, text: string) {
  return el("h1", { class: "view-title", tabindex: -1, "data-router-focus": "" }, text)
}

/** Loads the failed page again. */
const RetryButton = Page.component(
  { state: () => ({ retry: Button.local({ id: "market-retry" }) }) },
  ({ again }: { readonly again: () => void }, _, ui) => {
    const { retry } = ui.state.value
    return retry.render({}, () => Button.Root(ui, retry, { attrs: { on: { click: () => again() } } }, "Retry"))
  },
)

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
    ui.option(retry, (again) => RetryButton(ui, { again })),
    marketLink(ui, catalog, "← All markets", "markets", "back"),
  )

export const loadingView = (ui: Page.TemplateUI) =>
  ui.el("p", { class: "panel message", role: "status" }, "Loading market data…")

export const notFoundView = (ui: Page.TemplateUI, catalog: string) =>
  ui.el(
    "section",
    { class: "panel message" },
    marketHeading(ui.el, "Page not found"),
    marketLink(ui, catalog, "← All markets", "markets", "back"),
  )
