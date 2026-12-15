import type { Page } from "@adeptus/core/web"
import type { Market } from "./market"
import { marketHeading, marketLink } from "./ui"

export interface CatalogLinks {
  readonly filter: string
  readonly detail: (id: string) => string
  readonly live: (id: string) => string
}

/** The featured markets that match the filter in the URL. The list is read once; the
 * filter is applied while drawing. */
export const catalogView = (ui: Page.TemplateUI, markets: ReadonlyArray<Market>, q: string, links: CatalogLinks) => {
  const { el } = ui
  const needle = q.trim().toUpperCase()
  const rows = markets
    .filter((market) => market.id.includes(needle))
    .map((market) =>
      el(
        "li",
        { key: market.id, class: "market" },
        marketLink(el, links.detail(market.id), market.id, `pair-${market.id}`, "pair"),
        el("span", { class: "market-status" }, market.status === "online" ? "Available" : market.status),
        marketLink(el, links.live(market.id), "Watch live →", `live-${market.id}`, "text-link"),
      ),
    )

  return el(
    "section",
    { class: "page", "data-testid": "catalog" },
    el(
      "header",
      { class: "intro" },
      el("p", { class: "kicker" }, "Coinbase Exchange"),
      marketHeading(el, "USD markets"),
      el("p", { class: "dek" }, "Choose a market to see its 24-hour summary or follow trades in real time."),
    ),
    el(
      "section",
      { class: "panel" },
      el(
        "form",
        { class: "filter", method: "get", action: links.filter },
        el("label", { for: "market-filter" }, "Filter by symbol"),
        el("input", { id: "market-filter", name: "q", type: "search", placeholder: "BTC, ETH, SOL…", value: q }),
        el("button", { type: "submit" }, "Filter"),
      ),
      el("ul", { class: "markets" }, ...rows),
      el("p", { class: "muted", "data-testid": "empty", hidden: rows.length > 0 }, "No markets match your filter."),
    ),
  )
}
