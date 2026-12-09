import { Effect, Layer } from "effect"
import { Session } from "effect-router"
import * as Cache from "effect-router/cache"
import { app } from "../src/app"
import { DocumentShell, ServerRouter } from "effect-router/server"
import { MarketTrades } from "../src/data"
import { fetchTrades, marketReads } from "../src/data.server"
import * as Templates from "effect-router/renderer/template"

// The fixture only controls the provider. HTML, patches and hydration use the real market page.
export function renderMarket(request: Request, wait: () => Promise<void>, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    streamTimeout: "15 minutes",
    cache: Cache.memory,
    requestLayer: () => Layer.merge(marketReads, MarketTrades.toLayer((args, ctx) =>
      Effect.andThen(Effect.promise(wait), fetchTrades(args, ctx)))),
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer))))
}
