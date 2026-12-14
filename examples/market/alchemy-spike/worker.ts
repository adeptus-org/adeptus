import { Effect, Layer, Schema } from "effect"
import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import { createWorker } from "@adeptus/core/worker"
import type { Bindings } from "../alchemy.run"
import { app } from "../src/app"
import { MarketList } from "../src/data"
import { marketReads } from "../src/data.server"
import { marketHttp } from "../src/http.server"
import { failure, Market } from "../src/market"

const decodeMarkets = Schema.decodeUnknownEffect(Schema.Array(Market))
const catalog = (db: Bindings["DB"]) => MarketList.toLayer(() =>
  Effect.tryPromise({
    try: async () => (await db.prepare(`
      SELECT symbol || '-USD' AS id, symbol AS base_currency, 'USD' AS quote_currency,
             symbol || '/USD' AS display_name, 'D1 · ' || revision AS status
      FROM catalog CROSS JOIN catalog_revision ORDER BY rank
    `).all<unknown>()).results,
    catch: () => failure("http", "Could not load the catalog.", 503),
  }).pipe(
    Effect.flatMap(results => decodeMarkets(results).pipe(
      Effect.mapError(() => failure("invalid-data", "The catalog has an unexpected format.")),
    )),
  ),
)

export default createWorker<Bindings>(({ DB }) => {
  // Override only the catalog. The detail and trades still come from Coinbase.
  const reads = Layer.merge(marketReads, catalog(DB))
  const { render } = createServerEntry(app, {
    cache: Cache.memory,
    scriptNonce: import.meta.env.PROD,
    requestLayer: () => reads,
  })
  return { render, ...marketHttp(reads) }
}, { apiPrefixes: ["/public-demo/_data"], indexRedirect: "/public-demo/" })
