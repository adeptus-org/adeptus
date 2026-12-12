import { Boolean as Bool, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { mount, queryRoute } from "effect-router/server/http"
import { type MarketError, marketDetailEndpoint, marketListEndpoint, marketTradesEndpoint } from "./data"
import type { marketReads } from "./data.server"

const status = (error: MarketError) =>
  error.status ?? Bool.match(error.kind === "timeout", { onTrue: () => 504, onFalse: () => 502 })
const reads = Layer.mergeAll(
  queryRoute(marketDetailEndpoint, { status }),
  queryRoute(marketTradesEndpoint, { status }),
  queryRoute(marketListEndpoint, { status }),
)

// Without JavaScript the refresh button asks for the same document again.
const refreshIntent = Schema.decodeUnknownEffect(Schema.Literal("refresh"))
const refresh = HttpRouter.add("POST", "/public-demo/item/:id", incoming =>
  HttpServerRequest.toWeb(incoming).pipe(
    Effect.tap(request => Effect.tryPromise(() => request.formData()).pipe(
      Effect.flatMap(fields => refreshIntent(fields.get("intent"))),
    )),
    Effect.match({
      onSuccess: request => HttpServerResponse.redirect(request.url, { status: 303 }),
      onFailure: () => HttpServerResponse.text("Invalid form", { status: 400 }),
    }),
  ))

export function marketHttp(services: typeof marketReads) {
  const routes = Layer.merge(reads.pipe(HttpRouter.provideRequest(services)), refresh)
  const api = HttpRouter.toWebHandler(routes, { disableLogger: true })
  const data = mount("/public-demo/_data", api)
  return {
    dispose: data.dispose,
    handleRequest: (request: Request) => Bool.match(request.method === "POST", {
      onTrue: () => api.handler(request),
      onFalse: () => data.handleRequest(request),
    }),
  }
}
