import { Option, Schema } from "effect"
import type { app } from "../src/app"
import { MarketTrades } from "../src/data"
import type { Trade } from "../src/market"
import { detail } from "../src/app"
import { units, usd, utc } from "../src/ui"
import { ServerPayload } from "@adeptus/core/internal"
import type { App, RoutesOfApp } from "@adeptus/core/web"

const readPayload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const readTrades = Schema.decodeUnknownSync(MarketTrades.success)

function rowsMatch(body: Element, trades: readonly Trade[]) {
  const rows = body.querySelectorAll<HTMLTableRowElement>("table.trades > tbody > tr")
  if (!trades.length) return rows.length === 0 && !!body.querySelector("p.muted")
  return (
    rows.length === trades.length &&
    trades.every((trade, index) => {
      const row = rows[index]
      const expected = [utc(trade.time), usd.format(Number(trade.price)), units.format(Number(trade.size))]
      return (
        row.dataset.tradeId === String(trade.trade_id) &&
        row.cells.length === expected.length &&
        expected.every((value, column) => row.cells[column].textContent === value)
      )
    })
  )
}

export function notify(phase: "mounted" | "adopted" | "error", message?: string) {
  window.dispatchEvent(new CustomEvent("market-client", { detail: { phase, message } }))
}

export function observeMarket(running: App<RoutesOfApp<typeof app>>, root: HTMLElement) {
  // The probe observes the mounted app and the wire payload to report what it adopted.
  const payload = readPayload(document.getElementById("router-state")?.textContent)
  const entry = payload.pending.find(({ query }) => query === MarketTrades.definition.name)
  if (
    !entry ||
    !payload.rendered ||
    payload.routeId !== detail.id ||
    payload.href !== location.pathname + location.search
  )
    throw new Error("The server state does not match this market.")
  const snapshot = () => {
    const screen = running.snapshot().screen
    const resource =
      screen._tag === "Ready" && screen.routeId === detail.id && "trades" in screen.resources
        ? screen.resources.trades
        : undefined
    const body = root.querySelector('[data-testid="trades"]')
    const held = running.router.store.peek(entry.key)
    const stored = Option.isSome(held) ? readTrades(held.value.data) : undefined
    return {
      source: "Outlet",
      routeId: screen.routeId,
      screen: screen._tag,
      resource: resource?._tag,
      store: stored ? "ready" : "empty",
      storedIds: stored?.map((trade) => String(trade.trade_id)) ?? [],
      resourceIds: resource?._tag === "Ready" ? resource.value.map((trade) => trade.trade_id) : [],
      matched:
        resource?._tag === "Ready" && !!body && !!stored && rowsMatch(body, stored) && rowsMatch(body, resource.value),
    }
  }
  Object.assign(window, { marketSnapshot: snapshot })
  const flags = document.documentElement.dataset
  flags.marketClient = "mounted"
  let adopted = false
  const report = () => {
    const actual = snapshot()
    flags.marketResource = actual.resource
    flags.marketStore = actual.store
    flags.marketStoreIds = actual.storedIds.join(",")
    if (!adopted && actual.matched) {
      adopted = true
      observer.disconnect()
      flags.marketAdopted = "true"
      notify("adopted")
    }
  }
  // Effect UI may paint on a later animation frame than the router's Store update.
  const observer = new MutationObserver(report)
  observer.observe(root, { childList: true, subtree: true, characterData: true })
  notify("mounted")
  running.subscribe(report)
  report()
}
