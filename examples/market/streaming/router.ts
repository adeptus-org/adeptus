import { Effect, Layer } from "effect"
import { Session } from "effect-router"
import { app } from "../src/app"
import { DocumentShell, ServerRouter } from "effect-router/server"
import { TradeRequest } from "./fixture-data"

// The fixture only controls the provider. HTML, patches and hydration use the real market page.
export function renderMarket(request: Request, wait: () => Promise<void>, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    streamTimeout: "15 minutes",
    requestLayer: () => Layer.succeed(TradeRequest, { wait }),
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.merge(Session.anonymous, DocumentShell.layer(template)))))
}
