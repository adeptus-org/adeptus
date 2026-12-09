import { Effect, Schema } from "effect"
import { Query } from "effect-router"
import { failure, featuredMarkets, Market, MarketDetails, MarketError, MarketId, MarketStats, Trade } from "./market"

export { Market, MarketDetails, MarketError, MarketId, MarketStats, Tick, Trade } from "./market"
export { MarketFeed, runMarketFeed } from "./ticker"

const productsUrl = (import.meta.env.VITE_MARKET_REST_ORIGIN ?? "https://api.exchange.coinbase.com") + "/products"
const productPath = (id: string) => "/" + encodeURIComponent(id)

const request = Effect.fn("Coinbase.get")(function*<A>(path: string, schema: Schema.Codec<A, unknown>, ctx: Query.Fetch) {
  const { response, body } = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(productsUrl + path, {
        signal: AbortSignal.any([signal, ctx.signal]),
        cache: ctx.cache,
        credentials: "omit",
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

export const MarketList = Query.define("public/MarketList", {
  success: Schema.Array(Market),
  error: MarketError,
  fetch: (_, ctx) => request("", Schema.Array(Market), ctx).pipe(
    Effect.map(featuredMarkets),
  ),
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
  whenStale: "wait",
  fetch: ({ id }, ctx) => request(productPath(id) + "/stats", MarketStats, ctx),
})

export const MarketDetail = Query.define("public/MarketDetail", {
  args: { id: MarketId },
  success: MarketDetails,
  error: MarketError,
  // The router bounds this composed query by the remaining lifetime of both REST responses.
  staleTime: "1 minute",
  whenStale: "wait",
  fetch: ({ id }) => Effect.gen(function*() {
    const market = yield* MarketById.get({ id })
    const stats = yield* StatsByMarket.get({ id: market.id })
    return { market, stats }
  }).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
})

export const MarketTrades = Query.define("public/MarketTrades", {
  args: { id: MarketId },
  success: Schema.Array(Trade),
  error: MarketError,
  fetch: ({ id }, ctx) => request(productPath(id) + "/trades?limit=5", Schema.Array(Trade), ctx),
})
