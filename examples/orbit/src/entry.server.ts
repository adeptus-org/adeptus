import { Effect, Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import * as Templates from "@adeptus/core/renderer/template"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { mount, mounts, queryRoute } from "@adeptus/core/server/http"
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
  queryRoute(thermalApi, { status: () => 503 }),
  queryRoute(spectrumApi),
).pipe(
  HttpRouter.provideRequest(reads.pipe(Layer.provide(silent))),
  Layer.merge(cacheRoutes()),
  Layer.merge(traces.route),
)

export const { handleRequest, dispose, apiPrefixes } = mounts(
  mount("/lab-api", HttpRouter.toWebHandler(routes, { disableLogger: true })),
  // The live telemetry: one feed of Server-Sent Events, on whatever host serves the entry.
  mount(eventsPath, HttpRouter.toWebHandler(telemetryRoute, { disableLogger: true })),
)

export function render(request: Request, template: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const trace = yield* traces.document(request, template)
      const run = ServerRouter.handler(app, {
        cache: Cache.memory,
        scriptNonce: import.meta.env.PROD,
        requestLayer: () => reads.pipe(Layer.provide(trace.layer)),
      })
      return yield* run(request).pipe(
        Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(trace.template), Templates.layer)),
      )
    }),
  )
}
