import { Schema } from "effect"
import { Query } from "@adeptus/core"
import { failure, Market, MarketDetails, MarketFailure, MarketId, Trade } from "./market"

export { Market, MarketDetails, MarketError, MarketFailure, MarketId, MarketStats, Tick, Trade } from "./market"
export { MarketFeed } from "./ticker"

export class MarketList extends Query.Service<MarketList>()("public/MarketList", {
  success: Schema.Array(Market),
  error: MarketFailure,
}) {}

export const marketStatsTag = Query.tag("market-stats", { id: MarketId })

export class MarketDetail extends Query.Service<MarketDetail>()("public/MarketDetail", {
  args: { id: MarketId },
  success: MarketDetails,
  error: MarketFailure,
  staleTime: "1 minute",
  whenStale: "wait",
  tags: (args) => [marketStatsTag(args)],
}) {}

export class MarketTrades extends Query.Service<MarketTrades>()("public/MarketTrades", {
  args: { id: MarketId },
  success: Schema.Array(Trade),
  error: MarketFailure,
}) {}

const onTransportError = () => failure("network", "Could not read the response from the market server.")
export const marketListEndpoint = Query.endpoint(MarketList, { path: "/public-demo/_data/list", onTransportError })
export const marketDetailEndpoint = Query.endpoint(MarketDetail, {
  path: "/public-demo/_data/detail",
  onTransportError,
})
export const marketTradesEndpoint = Query.endpoint(MarketTrades, {
  path: "/public-demo/_data/trades",
  onTransportError,
})

export const marketClient = Query.client([marketListEndpoint, marketDetailEndpoint, marketTradesEndpoint])
