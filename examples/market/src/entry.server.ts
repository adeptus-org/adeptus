import { Effect, Layer, Match, Option } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import * as Templates from "@adeptus/core/renderer/template"
import { app } from "./app"
import { marketReads } from "./data.server"
import { marketHttp } from "./http.server"

export const { handleRequest, dispose } = marketHttp(marketReads)

export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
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
  // The public demo has no session: every request is the same anonymous reader.
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer))))
}
