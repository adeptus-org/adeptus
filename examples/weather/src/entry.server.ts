import { Effect, Layer, Match } from "effect"
import { HttpRouter } from "effect/http"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import * as Templates from "@adeptus/core/renderer/template"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { mount, queryRoute } from "@adeptus/core/server/http"
import { app } from "./app"
import { airEndpoint, citiesEndpoint, cityEndpoint, extendedEndpoint } from "./data"
import { weatherReads } from "./data.server"
import type { WeatherError } from "./domain"

const status = ({ kind }: WeatherError) => Match.value(kind).pipe(
  Match.when("not-found", () => 404),
  Match.when("timeout", () => 504),
  Match.when("upstream", () => 502),
  Match.exhaustive,
)
const reads = Layer.mergeAll(
  queryRoute(citiesEndpoint, { status }),
  queryRoute(cityEndpoint, { status }),
  queryRoute(extendedEndpoint, { status }),
  queryRoute(airEndpoint, { status }),
).pipe(HttpRouter.provideRequest(weatherReads))

export const { handleRequest, dispose } = mount("/_data", HttpRouter.toWebHandler(reads, { disableLogger: true }))

export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    cache: Cache.memory,
    scriptNonce: import.meta.env.PROD,
    requestLayer: () => weatherReads,
  })
  return Effect.runPromise(
    handle(request).pipe(
      Effect.provide(Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer)),
    ),
  )
}
