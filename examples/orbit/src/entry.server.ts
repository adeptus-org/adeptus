import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Session } from "adeptus"
import * as Cache from "adeptus/cache"
import * as Templates from "adeptus/renderer/template"
import { DocumentShell, ServerRouter } from "adeptus/server"
import { mount, queryRoute } from "adeptus/server/http"
import { app } from "./app"
import { cacheRoutes } from "./cache/server"
import { attitudeApi, missionApi, passesApi, spectrumApi, thermalApi } from "./data"
import { reads } from "./data.server"

const routes = Layer.mergeAll(
  queryRoute(missionApi),
  queryRoute(passesApi),
  queryRoute(attitudeApi),
  queryRoute(thermalApi, { status: () => 503 }),
  queryRoute(spectrumApi),
).pipe(HttpRouter.provideRequest(reads), Layer.merge(cacheRoutes()))

export const { handleRequest, dispose } = mount("/lab-api", HttpRouter.toWebHandler(routes, { disableLogger: true }))

export function render(request: Request, template: string) {
  const run = ServerRouter.handler(app, {
    cache: Cache.memory,
    scriptNonce: import.meta.env.PROD,
    requestLayer: () => reads,
  })
  return Effect.runPromise(
    run(request).pipe(
      Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer)),
    ),
  )
}
