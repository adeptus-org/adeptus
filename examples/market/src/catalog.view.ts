import { Page } from "effect-router/web"
import { catalog, detail, live } from "./routes"
import { marketHeading, marketLink } from "./ui"

export const catalogView = Page.template(catalog, (page, { el }) => {
  const q = page.search.q ?? ""
  const needle = q.trim().toUpperCase()
  const rows = page.data.filter(market => market.id.includes(needle)).map(market =>
    el("li", { key: market.id, class: "market" },
      marketLink(el, page.href(detail, { id: market.id }), market.id, `par-${market.id}`, "pair"),
      el("span", { class: "market-status" }, market.status === "online" ? "Disponible" : market.status),
      marketLink(el, page.href(live, { id: market.id }), "Ver en vivo →", `vivo-${market.id}`, "text-link")))

  return el("section", { class: "page", "data-testid": "catalog" },
    el("header", { class: "intro" },
      el("p", { class: "kicker" }, "Coinbase Exchange"), marketHeading(el, "Mercados en dólares"),
      el("p", { class: "dek" }, "Abre una ficha para consultar sus últimas 24 horas o sigue las operaciones en vivo.")),
    el("section", { class: "panel" },
      el("form", { class: "filter", method: "get", action: page.href(catalog) },
        el("label", { for: "market-filter" }, "Filtrar por símbolo"),
        el("input", { id: "market-filter", name: "q", type: "search", placeholder: "BTC, ETH, SOL…", value: q }),
        el("button", { type: "submit" }, "Filtrar")),
      el("ul", { class: "markets" }, ...rows),
      el("p", { class: "muted", "data-testid": "empty", hidden: rows.length > 0 }, "Ningún mercado coincide con el filtro.")))
})
