import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { MarketDetails, Market, MarketStats, Trade } from "./market"
import { MarketTrades } from "./data"
import { marketHeading, marketLink, units, usd, utc } from "./ui"
import type { ElementBuilder } from "./ui"

const retryTrades = Page.ref<HTMLButtonElement, { readonly id: string }>()((button, { id }, tools, signal) =>
  Effect.sync(() => {
    button.addEventListener("click", () => tools.retryResource(MarketTrades, { id }), { signal })
  }),
)

function marketSummary(el: ElementBuilder, market: Market, stats: MarketStats) {
  function metric(label: string, value: string) {
    return el("div", { class: "metric" }, el("dt", {}, label), el("dd", {}, value))
  }
  return el(
    "div",
    { class: "panel" },
    el(
      "dl",
      { class: "metrics" },
      metric(`Last price · ${market.quote_currency}`, usd.format(Number(stats.last))),
      metric("Low", usd.format(Number(stats.low))),
      metric("High", usd.format(Number(stats.high))),
      metric(`Volume · ${market.base_currency}`, units.format(Number(stats.volume))),
    ),
  )
}

function tradesTable(el: ElementBuilder, market: Market, trades: readonly Trade[]) {
  if (!trades.length) return el("p", { class: "muted" }, "No trades yet for this market.")
  const columns = ["Time (UTC)", `Price · ${market.quote_currency}`, `Size · ${market.base_currency}`]
  const rows = trades.map((trade) =>
    el(
      "tr",
      { key: trade.trade_id, "data-trade-id": trade.trade_id },
      el("td", {}, utc(trade.time)),
      el("td", {}, usd.format(Number(trade.price))),
      el("td", {}, units.format(Number(trade.size))),
    ),
  )
  return el(
    "table",
    { class: "trades" },
    el("thead", {}, el("tr", {}, ...columns.map((title) => el("th", { scope: "col" }, title)))),
    el("tbody", {}, ...rows),
  )
}

/** How the recent trades region draws each state of its resource. */
export const tradesBranches = ({ el }: Page.TemplateUI, market: Market) => ({
  loading: () => el("p", { class: "muted", role: "status" }, "Loading trades…"),
  error: (error: { readonly message: string }) =>
    el(
      "div",
      {},
      el("p", { class: "problem", role: "alert" }, error.message),
      el("button", { class: "secondary", type: "button", ref: retryTrades({ id: market.id }) }, "Retry trades"),
    ),
  ready: (trades: readonly Trade[]) => tradesTable(el, market, trades),
})

export interface DetailParts<N, C> {
  readonly catalog: string
  readonly live: string
  /** The page's own address: the refresh form posts to it. */
  readonly self: string
  /** The submit button of the refresh form, named by the page's `refresh` intent. */
  readonly refresh: Page.TemplateNode<N, C>
  /** What the last refresh did, and a button to try a failed one again. */
  readonly feedback: Page.TemplateNode<N, C>
  /** The recent trades region, streamed after the summary. */
  readonly trades: Page.TemplateNode<N, C>
}

/** A market's 24-hour summary. Its trades arrive after it, in the same response. */
export const detailView = <N, C>({ el }: Page.TemplateUI, { market, stats }: MarketDetails, parts: DetailParts<N, C>) =>
  el(
    "section",
    { class: "page", "data-testid": "detail" },
    marketLink(el, parts.catalog, "← All markets", "markets", "back"),
    el("header", { class: "intro" }, el("p", { class: "kicker" }, "24-hour summary"), marketHeading(el, market.id)),
    marketSummary(el, market, stats),
    el(
      "div",
      { class: "actions" },
      marketLink(el, parts.live, "Watch live →", "watch-live", "primary"),
      el(
        "form",
        { id: `refresh-${market.id}`, class: "refresh", method: "post", action: parts.self },
        parts.refresh,
        parts.feedback,
      ),
    ),
    el("section", { class: "panel recent" }, el("h2", {}, "Recent trades"), parts.trades),
  )
