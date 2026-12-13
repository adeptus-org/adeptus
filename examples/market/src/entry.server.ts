import { Match, Option } from "effect"
import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { marketReads } from "./data.server"
import { marketHttp } from "./http.server"

export const { handleRequest, dispose } = marketHttp(marketReads)

export const { render } = createServerEntry(app, {
  // The demo ships the market's detail as a cache entry, with its own lifetime:
  // each request keeps what it reads in a memory cache of its own.
  cache: Cache.memory,
  scriptNonce: import.meta.env.PROD,
  requestLayer: () => marketReads,
  // A market's own failure says its status: not found and too many requests as they
  // are, a timeout 504, anything else 502. Any other screen has the default.
  status: ({ screen }) =>
    Option.liftPredicate(screen, (one) => one._tag === "Failed").pipe(
      Option.flatMap((failed) => Option.liftPredicate(failed.error, (error) => error._tag === "LoadFailed")),
      Option.flatMap((failed) => Option.liftPredicate(failed.error, (error) => error._tag === "MarketError")),
      Option.map((error) =>
        Match.value(error).pipe(
          Match.when({ status: (status: number) => status === 404 || status === 429 }, ({ status }) => status),
          Match.when({ kind: "timeout" }, () => 504),
          Match.orElse(() => 502),
        )),
    ),
})
