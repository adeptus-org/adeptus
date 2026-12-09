import { Effect, Layer, Schema } from "effect"
import { Query } from "effect-router"
import { failure, featuredMarkets, Market, MarketError, MarketId, MarketStats, Trade } from "./market"

import { MarketList, MarketDetail, MarketTrades, marketStatsTag } from "./data"

const productsUrl = (import.meta.env.VITE_MARKET_REST_ORIGIN ?? "https://api.exchange.coinbase.com") + "/products"
const productPath = (id: string) => "/" + encodeURIComponent(id)

const request = Effect.fn("Coinbase.get")(function*<A>(path: string, schema: Schema.Codec<A, unknown>, ctx: Query.Fetch) {
  const { response, body } = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(productsUrl + path, {
        signal: AbortSignal.any([signal, ctx.signal]),
        // Workers use the default HTTP cache policy when the option is omitted.
        cache: ctx.cache === "default" ? undefined : ctx.cache,
        credentials: "omit",
        headers: { "user-agent": "EffectRouter-Market/0.1" },
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw failure("http", `Coinbase respondió con HTTP ${response.status}.`, response.status)
      }
      return { response, body: await response.text() }
    },
    catch: (error) => error instanceof MarketError ? error : failure("network", "No se pudo leer la respuesta de Coinbase."),
  }).pipe(Effect.timeoutOrElse({
    duration: "12 seconds",
    orElse: () => Effect.fail(failure("timeout", "Coinbase tardó más de 12 segundos en responder.")),
  }))
  const value = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(body).pipe(
    Effect.mapError(() => failure("invalid-data", "La respuesta de Coinbase tiene un formato inesperado.")),
  )
  ctx.respond(response)
  return value
})

export const MarketById = Query.define("public/MarketById", {
  args: { id: MarketId },
  success: Market,
  error: MarketError,
  fetch: Effect.fnUntraced(function*({ id }, ctx) {
    const market = yield* request(productPath(id), Market, ctx)
    if (market.id !== id) return yield* failure("invalid-data", "Coinbase respondió con otro mercado.")
    return market
  }),
})

export const StatsByMarket = Query.define("public/StatsByMarket", {
  args: { id: MarketId },
  success: MarketStats,
  error: MarketError,
  whenStale: "wait", tags: args => [marketStatsTag(args)],
  fetch: ({ id }, ctx) => request(productPath(id) + "/stats", MarketStats, ctx),
})

export const fetchList: Query.Fetcher<{}, readonly Market[], MarketError> = (_, ctx) =>
  request("", Schema.Array(Market), ctx).pipe(Effect.map(featuredMarkets))

export const fetchTrades: Query.Fetcher<{ readonly id: string }, readonly Trade[], MarketError> = ({ id }, ctx) =>
  request(productPath(id) + "/trades?limit=5", Schema.Array(Trade), ctx)

export const marketReads = Layer.mergeAll(
  MarketList.toLayer(fetchList),
  MarketDetail.toLayer(({ id }) => Effect.gen(function*() {
    const market = yield* MarketById.get({ id })
    const stats = yield* StatsByMarket.get({ id: market.id })
    return { market, stats }
  }).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die))),
  MarketTrades.toLayer(fetchTrades),
)
