import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { runMarketFeed } from "./data"
import type { Tick } from "./data"
import { catalog, detail, live } from "./routes"
import { marketHeading, marketLink, usd, utc } from "./ui"

// The ticker belongs to this mounted element; the server only describes its markup.
const mountTicker = Page.ref<HTMLElement>()((page, _tools, signal) =>
  Effect.sync(() => {
    const id = page.dataset.market!
    const status = page.querySelector<HTMLElement>(".stream-status")!
    const toggle = page.querySelector<HTMLButtonElement>(".live-tools button")!
    const problem = page.querySelector<HTMLElement>(".problem")!
    const tally = page.querySelector<HTMLElement>(".muted.tally")!
    const empty = page.querySelector<HTMLElement>(".muted.empty")!
    const table = page.querySelector<HTMLTableElement>("table.trades")!
    const tableBody = table.tBodies[0]!
    let connection: AbortController | undefined
    let count = 0
    function showTick(tick: Tick) {
      page.dataset.state = "live"
      page.dataset.count = String(++count)
      status.textContent = "Live"
      tally.textContent = `${count} ${count === 1 ? "event received" : "events received"} · Last 12 trades`
      empty.hidden = true
      table.hidden = false
      const row = tableBody.insertRow(0)
      row.dataset.tradeId = String(tick.trade_id)
      for (const value of [utc(tick.time), usd.format(Number(tick.price)), String(tick.trade_id)]) {
        row.insertCell().textContent = value
      }
      if (tableBody.rows.length > 12) tableBody.deleteRow(-1)
    }
    function connect() {
      const session = new AbortController()
      connection = session
      const connected = AbortSignal.any([signal, session.signal])
      page.dataset.state = "connecting"
      page.dataset.count = "0"
      count = 0
      problem.textContent = ""
      tally.textContent = ""
      empty.hidden = false
      table.hidden = true
      tableBody.replaceChildren()
      status.textContent = "Connecting…"
      toggle.textContent = "Stop"
      runMarketFeed(id, connected, showTick, (error) => {
        page.dataset.state = "failed"
        empty.hidden = true
        problem.textContent = error.message
        status.textContent = "Connection lost"
        toggle.textContent = "Reconnect"
        connection = undefined
      })
    }
    toggle.addEventListener("click", () => {
      if (!connection) return connect()
      connection.abort()
      connection = undefined
      page.dataset.state = "paused"
      empty.hidden = true
      status.textContent = "Feed stopped"
      toggle.textContent = "Reconnect"
    }, { signal })
    connect()
  }))

export const liveView = Page.template(live, (page, { el }) => {
  const id = page.data
  const columns = ["Time (UTC)", `Price · ${id.split("-")[1]}`, "Trade ID"]
  return el("section", { class: "page", "data-testid": "live", "data-market": id, ref: mountTicker() },
    marketLink(el, page.href(catalog), "← All markets", "markets", "back"),
    el("header", { class: "intro" },
      el("p", { class: "kicker" }, "Coinbase Exchange · WebSocket"), marketHeading(el, `${id} live`)),
    el("section", { class: "panel live-panel" },
      el("div", { class: "live-tools" },
        el("span", { class: "stream-status", role: "status" }, "Connecting…"),
        el("button", { class: "secondary", type: "button" }, "Stop")),
      el("p", { class: "problem", role: "alert" }),
      el("p", { class: "muted tally" }),
      el("p", { class: "muted empty" }, "Waiting for the first trade…"),
      el("table", { class: "trades", hidden: true },
        el("thead", {}, el("tr", {}, ...columns.map(title => el("th", { scope: "col" }, title)))),
        el("tbody", {}))),
    marketLink(el, page.href(detail, { id }), "View 24-hour summary →", "view-summary", "text-link"))
})
