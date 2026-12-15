import { Effect, Layer, Schema } from "effect"
import { createServerEntry } from "@adeptus/core/server"
import { createWorker } from "@adeptus/core/worker"
import type { Bindings } from "../alchemy.run"
import { app, queries } from "../src/app"
import { options } from "../src/app.server"
import { MarketList } from "../src/data"
import { marketReads } from "../src/data.server"
import actions from "../src/detail.actions.server"
import { failure, Market } from "../src/market"

const decodeMarkets = Schema.decodeUnknownEffect(Schema.Array(Market))
const catalog = (db: Bindings["DB"]) =>
  MarketList.toLayer(() =>
    Effect.tryPromise({
      try: async () =>
        (
          await db
            .prepare(`
      SELECT symbol || '-USD' AS id, symbol AS base_currency, 'USD' AS quote_currency,
             symbol || '/USD' AS display_name, 'D1 · ' || revision AS status
      FROM catalog CROSS JOIN catalog_revision ORDER BY rank
    `)
            .all<unknown>()
        ).results,
      catch: () => failure("http", "Could not load the catalog.", 503),
    }).pipe(
      Effect.flatMap((results) =>
        decodeMarkets(results).pipe(
          Effect.mapError(() => failure("invalid-data", "The catalog has an unexpected format.")),
        ),
      ),
    ),
  )

export default createWorker<Bindings>(
  ({ DB }) => {
    // Override only the catalog. The detail and trades still come from Coinbase.
    return createServerEntry(app, {
      ...options,
      appLayer: Layer.merge(marketReads, catalog(DB)),
      queries,
      actions,
      requireEveryForm: true,
      scriptNonce: import.meta.env.PROD,
    })
  },
  { apiPrefixes: ["/public-demo/_data"], indexRedirect: "/public-demo/" },
)
