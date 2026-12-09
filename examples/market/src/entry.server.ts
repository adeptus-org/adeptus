import { Effect, Layer, Match, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Session } from "effect-router"
import { Store } from "effect-router/advanced"
import { DocumentShell, queryHandler, ServerRouter } from "effect-router/server"
import { app } from "./app"
import { MarketError, marketDetailEndpoint, marketListEndpoint, marketTradesEndpoint } from "./data"
import { marketReads } from "./data.server"

const status = (error: MarketError) => error.status ?? (error.kind === "timeout" ? 504 : 502)
type ReadHandler = (request: Request) => Effect.Effect<Response, never, Layer.Success<typeof marketReads>>
const endpoints = new Map<string, ReadHandler>([
  [marketDetailEndpoint.path, queryHandler(marketDetailEndpoint, { status })],
  [marketTradesEndpoint.path, queryHandler(marketTradesEndpoint, { status })],
  [marketListEndpoint.path, queryHandler(marketListEndpoint, { status })],
])

const detailPath = /^\/public-demo\/item\/[^/]+\/?$/

export function handleRequest(request: Request): Promise<Response> | undefined {
  const url = new URL(request.url)
  if (request.method === "POST" && detailPath.test(url.pathname)) {
    // Market's document refresh only rereads the public quote.
    return request.formData().then(fields => fields.get("intent") === "refresh"
      ? Response.redirect(url, 303)
      : new Response("Unknown action", { status: 400 }), () => new Response("Invalid form", { status: 400 }))
  }
  const handler = endpoints.get(url.pathname)
  if (handler) return Effect.runPromise(handler(request).pipe(Effect.provide(marketReads)), { signal: request.signal })
  return undefined
}

export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    // The demo ships the market's detail as a cache entry, with its own lifetime:
    // each request keeps what it reads in a memory cache of its own.
    cache: Store.memory.pipe(Layer.provide(KeyValueStore.layerMemory)),
    scriptNonce: import.meta.env.PROD,
    requestLayer: () => marketReads,
    // A market's own failure says its status: not found and too many requests as they
    // are, a timeout 504, anything else 502. Any other screen has the default.
    status: ({ screen }) =>
      Option.liftPredicate(screen, (one) => one._tag === "Failed").pipe(
        Option.flatMap((failed) => Option.liftPredicate(failed.error, (error) => error._tag === "LoadFailed")),
        Option.flatMap((failed) => Option.liftPredicate(failed.error, (error) => error._tag === "MarketError")),
        Option.map((error) =>
          Match.value(error).pipe(
            Match.when({ status: (status: number) => status === 404 || status === 429 }, ({ status }) => status),
            Match.when({ kind: "timeout" }, () => 504),
            Match.orElse(() => 502),
          )),
      ),
  })
  // The public demo has no session: every request is the same anonymous reader.
  return Effect.runPromise(handle(request).pipe(Effect.provide(Layer.merge(Session.anonymous, DocumentShell.layer(template)))))
}
