import { Effect, Layer } from "effect"
import { Session } from "effect-router"
import * as Cache from "effect-router/cache"
import * as Templates from "effect-router/renderer/template"
import { DocumentShell, queryHandler, ServerRouter } from "effect-router/server"
import { app } from "./app"
import { airEndpoint, citiesEndpoint, cityEndpoint, extendedEndpoint } from "./data"
import { weatherReads } from "./data.server"
import type { WeatherError } from "./domain"

const status = (error: WeatherError) =>
  error.kind === "not-found" ? 404 : error.kind === "timeout" ? 504 : 502

type ReadHandler = (request: Request) => Effect.Effect<Response, never, Layer.Success<typeof weatherReads>>

const endpoints = new Map<string, ReadHandler>([
  [citiesEndpoint.path, queryHandler(citiesEndpoint, { status })],
  [cityEndpoint.path, queryHandler(cityEndpoint, { status })],
  [extendedEndpoint.path, queryHandler(extendedEndpoint, { status })],
  [airEndpoint.path, queryHandler(airEndpoint, { status })],
])

export function handleRequest(request: Request): Promise<Response> | undefined {
  const url = new URL(request.url)
  const handler = endpoints.get(url.pathname)
  if (handler) {
    return Effect.runPromise(handler(request).pipe(Effect.provide(weatherReads)), { signal: request.signal })
  }
  return undefined
}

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
