import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Session } from "effect-router"
import { Store } from "effect-router/advanced"
import { app } from "../src/app"
import { DocumentShell, ServerRouter } from "effect-router/server"
import { MarketTrades } from "../src/data"
import { fetchTrades, marketReads } from "../src/data.server"

// The fixture only controls the provider. HTML, patches and hydration use the real market page.
export function renderMarket(request: Request, wait: () => Promise<void>, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    streamTimeout: "15 minutes",
    cache: Store.memory.pipe(Layer.provide(KeyValueStore.layerMemory)),
    requestLayer: () => Layer.merge(marketReads, MarketTrades.toLayer((args, ctx) =>
      Effect.andThen(Effect.promise(wait), fetchTrades(args, ctx)))),
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.merge(Session.anonymous, DocumentShell.layer(template)))))
}
