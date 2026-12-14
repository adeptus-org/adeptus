import { Effect, Predicate } from "effect"
import { Page, SubmitStatus } from "@adeptus/core/web"
import type { Market, MarketStats, Trade } from "./market"
import { MarketTrades } from "./data"
import { catalog, detail, live } from "./routes"
import { marketHeading, marketLink, units, usd, utc } from "./ui"
import type { ElementBuilder } from "./ui"

const refreshButton = 'button[name="intent"][value="refresh"]'

const bindRefresh = Page.ref<HTMLFormElement>()((form, tools) =>
  Effect.sync(() => {
    const submit = form.querySelector<HTMLButtonElement>(refreshButton)!
    const feedback = form.querySelector<HTMLElement>('[role="status"]')!
    const retry = form.querySelector<HTMLButtonElement>('[data-testid="retry-action"]')!
    tools.submitState(submit, (state) => {
      feedback.dataset.state = state._tag
      feedback.textContent = SubmitStatus.match(state, {
        Idle: () => "", Pending: () => "Refreshing…", Succeeded: () => "",
        Invalid: () => "The refresh was not valid.",
        Refused: ({ error }) => Predicate.hasProperty(error, "message") ? String(error.message) : "The market could not be refreshed.",
        Failed: ({ message }) => message,
      })
      retry.hidden = !SubmitStatus.isAnyOf(["Refused", "Failed"])(state)
      retry.onclick = SubmitStatus.isAnyOf(["Refused", "Failed"])(state) ? state.retry : null
    })
  }))

const retryTrades = Page.ref<HTMLButtonElement, { readonly id: string }>()((button, { id }, tools) =>
  Effect.sync(() => {
    button.onclick = () => tools.retryResource(MarketTrades, { id })
  }))

function marketSummary(el: ElementBuilder, market: Market, stats: MarketStats) {
  function metric(label: string, value: string) {
    return el("div", { class: "metric" }, el("dt", {}, label), el("dd", {}, value))
  }
  return el("div", { class: "panel" },
    el("dl", { class: "metrics" },
      metric(`Last price · ${market.quote_currency}`, usd.format(Number(stats.last))),
      metric("Low", usd.format(Number(stats.low))),
      metric("High", usd.format(Number(stats.high))),
      metric(`Volume · ${market.base_currency}`, units.format(Number(stats.volume))),
    ),
  )
}

function refreshForm(el: ElementBuilder, id: string, action: string) {
  return el("form", { id, class: "refresh", method: "post", action, ref: bindRefresh() },
    el("button", { class: "secondary", type: "submit", name: "intent", value: "refresh" }, "Refresh quote"),
    el("span", { class: "action-feedback", role: "status", "data-testid": "action-feedback" }),
    el("button", { class: "secondary", type: "button", hidden: true, "data-testid": "retry-action" }, "Retry"),
  )
}

function tradesTable(el: ElementBuilder, market: Market, trades: readonly Trade[]) {
  if (!trades.length) return el("p", { class: "muted" }, "No trades yet for this market.")
  const columns = ["Time (UTC)", `Price · ${market.quote_currency}`, `Size · ${market.base_currency}`]
  const rows = trades.map(trade => el("tr", { key: trade.trade_id, "data-trade-id": trade.trade_id },
    el("td", {}, utc(trade.time)), el("td", {}, usd.format(Number(trade.price))), el("td", {}, units.format(Number(trade.size))),
  ))
  return el("table", { class: "trades" },
    el("thead", {}, el("tr", {}, ...columns.map(title => el("th", { scope: "col" }, title)))),
    el("tbody", {}, ...rows),
  )
}

export const detailView = Page.template(detail, (page, ui) => {
  const { el } = ui
  const { market, stats } = page.data
  const id = market.id
  const formId = `refresh-${id}`

  return el("section", { class: "page", "data-testid": "detail" },
    marketLink(el, page.href(catalog), "← All markets", "markets", "back"),
    el("header", { class: "intro" },
      el("p", { class: "kicker" }, "24-hour summary"),
      marketHeading(el, id)),
    marketSummary(el, market, stats),
    el("div", { class: "actions" },
      marketLink(el, page.href(live, { id }), "Watch live →", "watch-live", "primary"),
      refreshForm(el, formId, page.href(detail, { id }))),
    el("section", { class: "panel recent" },
      el("h2", {}, "Recent trades"),
      ui.stream(page.resources.trades, {
        loading: () => el("p", { class: "muted", role: "status" }, "Loading trades…"),
        error: error => el("div", {},
          el("p", { class: "problem", role: "alert" }, error.message),
          el("button", { class: "secondary", type: "button", ref: retryTrades({ id }) }, "Retry trades")),
        ready: trades => tradesTable(el, market, trades),
      }, { "data-testid": "trades" })),
  )
})
