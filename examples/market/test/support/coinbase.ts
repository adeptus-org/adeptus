// Representative wire responses for controlled QA. The demo imports none of these.
export const apiOrigin = "https://api.exchange.coinbase.com"
export const feed = "wss://ws-feed.exchange.coinbase.com"
export const marketIds = ["BTC-USD", "ETH-USD", "SOL-USD"]
export const product = (id: string) => ({
  id,
  base_currency: id.split("-")[0],
  quote_currency: "USD",
  display_name: id.replace("-", "/"),
  status: "online",
})
export const stats = { open: "99.51", high: "105.10", low: "98.14", last: "101.23", volume: "125.431" }
export const trade = (tradeId: number) => ({
  trade_id: tradeId,
  price: "101.23",
  size: "0.1",
  side: "buy",
  time: "2026-12-07T12:34:56.000Z",
})

export function wireResponse(url: URL) {
  if (url.pathname === "/products") return marketIds.map(product)
  for (const id of marketIds) {
    const path = "/products/" + id
    if (url.pathname === path) return product(id)
    if (url.pathname === path + "/stats") return stats
    if (url.pathname === path + "/trades" && url.searchParams.get("limit") === "5") return [trade(97)]
  }
  throw new Error("Unexpected fixture request: " + url.pathname + url.search)
}
