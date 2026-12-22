import { Effect, Layer, Option } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import * as Templates from "@adeptus/core/renderer/template"
import { createServerEntry, DocumentShell, ServerRouter } from "@adeptus/core/server"
import { queryRoute } from "@adeptus/core/server/http"
import { app } from "./app"
import { cacheRoutes } from "./cache/server"
import { attitudeApi, missionApi, passesApi, spectrumApi, thermalApi } from "./data"
import { telemetryRoute } from "./live/feed"
import { eventsPath } from "./live/protocol"
import { reads } from "./data.server"
import { createTraces, silent } from "./timing/server"

const traces = createTraces()

const routes = Layer.mergeAll(
  queryRoute(missionApi),
  queryRoute(passesApi),
  queryRoute(attitudeApi),
  queryRoute(thermalApi),
  queryRoute(spectrumApi),
  cacheRoutes(),
  traces.route,
  telemetryRoute,
)

export const { handleRequest, dispose, apiPrefixes } = createServerEntry(app, {
  routes,
  apiPrefixes: ["/lab-api", eventsPath],
  requestLayer: () => reads.pipe(Layer.provide(silent)),
})

export function render(request: Request, template: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const trace = yield* traces.document(request, template)
      const run = ServerRouter.handler(app, {
        cache: Cache.memory,
        scriptNonce: import.meta.env.PROD,
        requestLayer: () => reads.pipe(Layer.provide(trace.layer)),
      })
      const response = yield* run(request).pipe(
        Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(trace.template), Templates.layer)),
      )
      return Option.match(trace.timing, {
        onNone: () => response,
        onSome: (timing) => {
          const headers = new Headers(response.headers)
          headers.append("server-timing", timing)
          return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
        },
      })
    }),
  )
}
