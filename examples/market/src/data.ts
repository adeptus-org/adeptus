import { Layer, Schema } from "effect"
import { Query } from "effect-router"
import { failure, Market, MarketDetails, MarketError, MarketId, Trade } from "./market"

export { Market, MarketDetails, MarketError, MarketId, MarketStats, Tick, Trade } from "./market"
export { MarketFeed, runMarketFeed } from "./ticker"

export class MarketList extends Query.Service<MarketList>()("public/MarketList", {
  success: Schema.Array(Market), error: MarketError,
}) {}

export const marketStatsTag = ({ id }: { readonly id: string }) => "market-stats:" + id

export class MarketDetail extends Query.Service<MarketDetail>()("public/MarketDetail", {
  args: { id: MarketId }, success: MarketDetails, error: MarketError,
  staleTime: "1 minute", whenStale: "wait", tags: args => [marketStatsTag(args)],
}) {}

export class MarketTrades extends Query.Service<MarketTrades>()("public/MarketTrades", {
  args: { id: MarketId }, success: Schema.Array(Trade), error: MarketError,
}) {}

const onTransportError = () => failure("network", "No se pudo leer la respuesta del servidor de mercados.")
export const marketListEndpoint = Query.endpoint(MarketList, { path: "/public-demo/_data/list", onTransportError })
export const marketDetailEndpoint = Query.endpoint(MarketDetail, { path: "/public-demo/_data/detail", onTransportError })
export const marketTradesEndpoint = Query.endpoint(MarketTrades, { path: "/public-demo/_data/trades", onTransportError })

export const marketClient = Layer.mergeAll(
  MarketList.toLayer(marketListEndpoint.fetch),
  MarketDetail.toLayer(marketDetailEndpoint.fetch),
  MarketTrades.toLayer(marketTradesEndpoint.fetch),
)
