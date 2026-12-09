import { Context, Effect } from "effect"
import { MarketTrades as productionTrades } from "../src/data"

export * from "../src/data"

export class TradeRequest extends Context.Service<TradeRequest, { wait: () => Promise<void> }>()("streamed-market/TradeRequest") {}

// The user controls when the provider starts. Its real timeout still applies once started.
export const MarketTrades = {
  ...productionTrades,
  fetcher: Effect.map(productionTrades.fetcher, (fetch) => (
    ...args: Parameters<typeof fetch>
  ) => Effect.gen(function*() {
    const request = yield* TradeRequest
    yield* Effect.promise(request.wait)
    return yield* fetch(...args)
  })),
}
