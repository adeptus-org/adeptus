import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import type { Market } from "./market"
import { marketHeading, marketLink } from "./ui"

export interface CatalogLinks {
  readonly filter: string
  readonly detail: (id: string) => string
  readonly live: (id: string) => string
}

/** A native GET form: the filter goes into the URL, with or without JavaScript. */
const FilterForm = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "market-filter" }),
      submit: Button.local({ id: "market-filter-submit", type: "submit" }),
    }),
  },
  ({ action, q }: { readonly action: string; readonly q: string }, _, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "form",
      { class: "filter", method: "get", action },
      ui.el("label", { for: "market-filter" }, "Filter by symbol"),
      field.render({ defaultValue: q }, () =>
        Input.Root(ui, field, {
          attrs: { id: "market-filter", name: "q", type: "search", placeholder: "BTC, ETH, SOL…", value: q },
        }),
      ),
      submit.render({}, () => Button.Root(ui, submit, {}, "Filter")),
    )
  },
)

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
        marketLink(ui, links.detail(market.id), market.id, `pair-${market.id}`, "pair"),
        el("span", { class: "market-status" }, market.status === "online" ? "Available" : market.status),
        marketLink(ui, links.live(market.id), "Watch live →", `live-${market.id}`, "text-link"),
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
      FilterForm(ui, { action: links.filter, q }),
      el("ul", { class: "markets" }, ...rows),
      el("p", { class: "muted", "data-testid": "empty", hidden: rows.length > 0 }, "No markets match your filter."),
    ),
  )
}
