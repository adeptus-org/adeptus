import { Context, Effect, Layer, Ref, type Scope } from "effect"
import { constVoid } from "effect/Function"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { MarketDetails, Market, MarketStats, Trade } from "./market"
import { MarketTrades } from "./data"
import { marketHeading, marketLink, units, usd, utc } from "./ui"
import type { ElementBuilder } from "./ui"

/** Reads a market's trades again, without its summary. Only a mounted view can retry a
 * resource, so the retry button's ref hands this service the way while it is on screen. */
export class TradesRetry extends Context.Service<
  TradesRetry,
  {
    readonly offer: (retry: () => void) => Effect.Effect<void, never, Scope.Scope>
    readonly retry: Effect.Effect<void>
  }
>()("market/TradesRetry") {
  static readonly layer = Layer.effect(
    TradesRetry,
    Effect.map(Ref.make<() => void>(constVoid), (current) =>
      TradesRetry.of({
        offer: (retry) => Effect.acquireRelease(Ref.set(current, retry), () => Ref.set(current, constVoid)),
        retry: Effect.flatMap(Ref.get(current), (retry) => Effect.sync(retry)),
      }),
    ),
  )
}

const offerRetry = Page.ref<HTMLButtonElement, { readonly id: string }>()((_button, { id }, tools) =>
  Effect.flatMap(TradesRetry, (trades) => trades.offer(() => tools.retryResource(MarketTrades, { id }))),
)

const RetryTrades = Page.component(
  {
    state: () => ({ again: Button.local({ id: "retry-trades" }) }),
    uses: { trades: TradesRetry },
  },
  ({ id }: { readonly id: string }, { trades }, ui) => {
    const { again } = ui.state.value
    return again.render({}, () =>
      Button.Root(
        ui,
        again,
        { attrs: { class: "secondary", ref: offerRetry({ id }), on: { click: () => trades.retry } } },
        "Retry trades",
      ),
    )
  },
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
export const tradesBranches = (ui: Page.TemplateUI, market: Market) => ({
  loading: () => ui.el("p", { class: "muted", role: "status" }, "Loading trades…"),
  error: (error: { readonly message: string }) =>
    ui.el(
      "div",
      {},
      ui.el("p", { class: "problem", role: "alert" }, error.message),
      RetryTrades(ui, { id: market.id }),
    ),
  ready: (trades: readonly Trade[]) => tradesTable(ui.el, market, trades),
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
export const detailView = <N, C>(ui: Page.TemplateUI, { market, stats }: MarketDetails, parts: DetailParts<N, C>) => {
  const { el } = ui
  return el(
    "section",
    { class: "page", "data-testid": "detail" },
    marketLink(ui, parts.catalog, "← All markets", "markets", "back"),
    el("header", { class: "intro" }, el("p", { class: "kicker" }, "24-hour summary"), marketHeading(el, market.id)),
    marketSummary(el, market, stats),
    el(
      "div",
      { class: "actions" },
      marketLink(ui, parts.live, "Watch live →", "watch-live", "primary"),
      el(
        "form",
        { id: `refresh-${market.id}`, class: "refresh", method: "post", action: parts.self },
        parts.refresh,
        parts.feedback,
      ),
    ),
    el("section", { class: "panel recent" }, el("h2", {}, "Recent trades"), parts.trades),
  )
}
