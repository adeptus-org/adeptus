import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { app, queries } from "../src/app"
import { options } from "../src/app.server"
import actions from "../src/detail.actions.server"
import { createServerEntry, DocumentShell, ServerRouter } from "@adeptus/core/server"
import { fetchTrades, marketReads, marketReadsWith } from "../src/data.server"
import { fixture } from "./fixture"
import * as Templates from "@adeptus/core/renderer/template"

const reads = marketReads.pipe(Layer.provide(fixture))
// Data endpoints and the refresh form run on the same entry as the app, over the fixture.
export const { handleRequest, dispose } = createServerEntry(app, { ...options, appLayer: reads, queries, actions })

// The fixture only controls the provider. HTML, patches and hydration use the real market page.
export function renderMarket(request: Request, wait: () => Promise<void>, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    streamTimeout: "15 minutes",
    cache: Cache.memory,
    requestLayer: () =>
      marketReadsWith((args, ctx) => Effect.andThen(Effect.promise(wait), fetchTrades(args, ctx))).pipe(
        Layer.provide(fixture),
      ),
  })
  return Effect.runPromise(
    handle(request).pipe(
      Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer)),
    ),
  )
}
