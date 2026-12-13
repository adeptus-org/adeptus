import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { app } from "../src/app"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { fetchTrades, marketReads, marketReadsWith } from "../src/data.server"
import { marketHttp } from "../src/http.server"
import { fixture } from "./fixture"
import * as Templates from "@adeptus/core/renderer/template"

const reads = marketReads.pipe(Layer.provide(fixture))
export const { handleRequest, dispose } = marketHttp(reads)

// The fixture only controls the provider. HTML, patches and hydration use the real market page.
export function renderMarket(request: Request, wait: () => Promise<void>, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    streamTimeout: "15 minutes",
    cache: Cache.memory,
    requestLayer: () => marketReadsWith((args, ctx) =>
      Effect.andThen(Effect.promise(wait), fetchTrades(args, ctx))).pipe(Layer.provide(fixture)),
  })
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer))))
}
