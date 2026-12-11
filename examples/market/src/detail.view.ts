import { Effect } from "effect"
import { Page } from "effect-router/web"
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
      feedback.textContent = state._tag === "Pending" ? "Actualizando…" : state._tag === "Failed" ? state.message : ""
      retry.hidden = state._tag !== "Failed"
      retry.onclick = state._tag === "Failed" ? state.retry : null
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
      metric(`Último precio · ${market.quote_currency}`, usd.format(Number(stats.last))),
      metric("Mínimo", usd.format(Number(stats.low))),
      metric("Máximo", usd.format(Number(stats.high))),
      metric(`Volumen · ${market.base_currency}`, units.format(Number(stats.volume))),
    ),
  )
}

function refreshForm(el: ElementBuilder, id: string, action: string) {
  return el("form", { id, class: "refresh", method: "post", action, ref: bindRefresh() },
    el("button", { class: "secondary", type: "submit", name: "intent", value: "refresh" }, "Actualizar cotización"),
    el("span", { class: "action-feedback", role: "status", "data-testid": "action-feedback" }),
    el("button", { class: "secondary", type: "button", hidden: true, "data-testid": "retry-action" }, "Reintentar"),
  )
}

function tradesTable(el: ElementBuilder, market: Market, trades: readonly Trade[]) {
  if (!trades.length) return el("p", { class: "muted" }, "El mercado todavía no registra operaciones.")
  const columns = ["Hora UTC", `Precio · ${market.quote_currency}`, `Cantidad · ${market.base_currency}`]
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
    marketLink(el, page.href(catalog), "← Todos los mercados", "mercados", "back"),
    el("header", { class: "intro" },
      el("p", { class: "kicker" }, "Resumen de 24 horas"),
      marketHeading(el, id)),
    marketSummary(el, market, stats),
    el("div", { class: "actions" },
      marketLink(el, page.href(live, { id }), "Ver en vivo →", "ver-vivo", "primary"),
      refreshForm(el, formId, page.href(detail, { id }))),
    el("section", { class: "panel recent" },
      el("h2", {}, "Últimas operaciones"),
      ui.stream(page.resources.trades, {
        loading: () => el("p", { class: "muted", role: "status" }, "Cargando operaciones…"),
        error: error => el("div", {},
          el("p", { class: "problem", role: "alert" }, error.message),
          el("button", { class: "secondary", type: "button", ref: retryTrades({ id }) }, "Reintentar operaciones")),
        ready: trades => tradesTable(el, market, trades),
      }, { "data-testid": "trades" })),
  )
})
