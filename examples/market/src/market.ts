import { Option, Schema } from "effect"

const featured = ["BTC-USD", "ETH-USD", "SOL-USD"]

export const MarketId = Schema.String.check(Schema.isPattern(/^[A-Z0-9]{1,24}-[A-Z0-9]{1,24}$/))
const decimal = Schema.String.check(Schema.isPattern(/^\d+(?:\.\d+)?$/), Schema.isMaxLength(48))
const parseTimestamp = Schema.decodeUnknownOption(Schema.DateTimeUtcFromString)
const timestamp = Schema.String.check(Schema.makeFilter((s) => Option.isSome(parseTimestamp(s))))
const tradeFields = {
  trade_id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  price: decimal,
  time: timestamp,
  side: Schema.Literals(["buy", "sell"]),
}

export const Market = Schema.Struct({
  id: Schema.NonEmptyString,
  base_currency: Schema.NonEmptyString,
  quote_currency: Schema.NonEmptyString,
  display_name: Schema.NonEmptyString,
  status: Schema.NonEmptyString,
})
export type Market = typeof Market.Type
export const featuredMarkets = (markets: readonly Market[]) =>
  featured.flatMap((id) => markets.find((market) => market.id === id) ?? [])

export const MarketStats = Schema.Struct({ open: decimal, high: decimal, low: decimal, last: decimal, volume: decimal })
export type MarketStats = typeof MarketStats.Type
export const MarketDetails = Schema.Struct({ market: Market, stats: MarketStats })
export type MarketDetails = typeof MarketDetails.Type
export const Trade = Schema.Struct({ ...tradeFields, size: decimal })
export type Trade = typeof Trade.Type
export const Tick = Schema.Struct({ ...tradeFields, product_id: MarketId })
export type Tick = typeof Tick.Type

export class MarketError extends Schema.TaggedError<MarketError>()("MarketError", {
  kind: Schema.Literals(["http", "network", "invalid-data", "timeout", "disconnected"]),
  status: Schema.NullOr(Schema.Int),
  message: Schema.String,
}) {}
export const failure = (kind: MarketError["kind"], message: string, status: number | null = null) =>
  new MarketError({ kind, status, message })

const answering = (status: number, holds: (error: MarketError) => boolean) =>
  MarketError.check(Schema.makeFilter(holds)).annotate({ httpApiStatus: status })

/** A market's failure, as its reads and its action declare it: one member for each
 * HTTP status it answers with. Coinbase's not found and too many requests as they are,
 * a timeout 504, anything else 502. */
export const MarketFailure = Schema.Union([
  answering(404, (error) => error.status === 404),
  answering(429, (error) => error.status === 429),
  answering(504, (error) => error.kind === "timeout"),
  MarketError.annotate({ httpApiStatus: 502 }),
])
