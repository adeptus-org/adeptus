import { Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { Query } from "@adeptus/core"
import { failure, featuredMarkets, Market, MarketError, MarketId, MarketStats, Trade } from "./market"

import { MarketList, MarketDetail, MarketTrades, marketStatsTag } from "./data"

const productsUrl = (import.meta.env.VITE_MARKET_REST_ORIGIN ?? "https://api.exchange.coinbase.com") + "/products"
const productPath = (id: string) => "/" + encodeURIComponent(id)

const networkError = () => failure("network", "Could not read the response from Coinbase.")
const request = Effect.fn("Coinbase.get")(
  function* <A>(path: string, schema: Schema.Codec<A, unknown>, ctx: Query.Fetch) {
    const client = HttpClient.withScope(yield* HttpClient.HttpClient)
    const response = yield* Query.withFetchOptions(
      ctx,
      client.get(productsUrl + path, {
        headers: { "user-agent": "Adeptus-Market/0.1" },
      }),
    ).pipe(Effect.mapError(networkError))
    yield* HttpClientResponse.filterStatusOk(response).pipe(
      Effect.mapError(() => failure("http", `Coinbase returned HTTP ${response.status}.`, response.status)),
    )
    // Keep read failures distinct from malformed JSON and schema violations.
    const body = yield* response.text.pipe(Effect.mapError(networkError))
    const value = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(body).pipe(
      Effect.mapError(() => failure("invalid-data", "Coinbase returned data in an unexpected format.")),
    )
    ctx.respond(new Headers(response.headers))
    return value
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: "12 seconds",
    orElse: () => Effect.fail(failure("timeout", "Coinbase did not respond within 12 seconds.")),
  }),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit" }),
)

export const MarketById = Query.define("public/MarketById", {
  args: { id: MarketId },
  success: Market,
  error: MarketError,
  fetch: Effect.fnUntraced(function* ({ id }, ctx) {
    const market = yield* request(productPath(id), Market, ctx)
    if (market.id !== id) return yield* failure("invalid-data", "Coinbase returned a different market.")
    return market
  }),
})

export const StatsByMarket = Query.define("public/StatsByMarket", {
  args: { id: MarketId },
  success: MarketStats,
  error: MarketError,
  whenStale: "wait",
  tags: (args) => [marketStatsTag(args)],
  fetch: ({ id }, ctx) => request(productPath(id) + "/stats", MarketStats, ctx),
})

export const fetchList: Query.Fetcher<{}, readonly Market[], MarketError, HttpClient.HttpClient> = (_, ctx) =>
  request("", Schema.Array(Market), ctx).pipe(Effect.map(featuredMarkets))

export const fetchTrades: Query.Fetcher<
  { readonly id: string },
  readonly Trade[],
  MarketError,
  HttpClient.HttpClient
> = ({ id }, ctx) => request(productPath(id) + "/trades?limit=5", Schema.Array(Trade), ctx)

export const marketReadsWith = (trades: typeof fetchTrades) =>
  Layer.mergeAll(
    MarketList.toLayer(fetchList),
    MarketDetail.toLayer(({ id }) =>
      Effect.gen(function* () {
        const market = yield* MarketById.get({ id })
        const stats = yield* StatsByMarket.get({ id: market.id })
        return { market, stats }
      }).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
    ),
    MarketTrades.toLayer(trades),
  ).pipe(Layer.provide(FetchHttpClient.layer))

export const marketReads = marketReadsWith(fetchTrades)
