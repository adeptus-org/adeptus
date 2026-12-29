import { Context, Effect, Layer, Option, type Scope } from "effect"
import { HttpEffect, HttpRouter, type HttpServerRequest } from "effect/http"
import type { Cache } from "../../core/cache/CachePort"
import type { Loads } from "../../core/loads/Loads"
import { CurrentRequest } from "../Request"
import { make as collectHeaders, ResponseHeaders } from "../ResponseHeaders"
import { requestContext, type Built } from "../RequestContext"

/** Only router registration and request markers may remain after composing a route layer. */
export type RouteInput<R = unknown> =
  | HttpRouter.HttpRouter
  | HttpRouter.Request<"Requires", R>
  | HttpRouter.Request<"GlobalRequires", R>
  | HttpRouter.Request<"Error" | "GlobalError", unknown>
export type RouteNeeds<R> = HttpRouter.Request.Only<"Requires" | "GlobalRequires", R>

export class HttpEndpoints extends Context.Service<HttpEndpoints, (request: Request) => Effect.Effect<Response>>()(
  "adeptus/HttpEndpoints",
) {}

/** The request as the host gave it, before the server's own signal joins it. */
class Incoming extends Context.Service<Incoming, Request>()("adeptus/IncomingRequest") {}

/** Compile routes once in the server scope. Effect HTTP transfers its request
 * scope to streamed response bodies, including on cancellation. */
export const endpoints = <R, A>(
  routes: Layer.Layer<never, unknown, RouteInput> | undefined,
  memo: Layer.MemoMap,
  cache: Layer.Layer<Cache, unknown, Loads> | undefined,
  services: (request: Request) => Layer.Layer<Exclude<R, Built | A>, unknown, Built | A>,
) =>
  Layer.effect(
    HttpEndpoints,
    Effect.gen(function* () {
      if (!routes) return () => Effect.die("No HTTP routes registered")
      // ServerEntry includes every Requires and GlobalRequires marker in R.
      const dispatch = yield* HttpRouter.toHttpEffect(routes as Layer.Layer<never, unknown, RouteInput<R>>)
      const app = yield* Effect.context<A>()
      const shutdown = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (controller) => Effect.sync(() => controller.abort()),
      )
      // A signal follows the ones it was made from only while its request is reachable, and
      // a host that reads a streamed body need not keep the request: the server does.
      const open = new Set<readonly [incoming: Request, request: Request]>()
      type Given = ResponseHeaders | Incoming
      type Needs = A | Given | Scope.Scope | HttpServerRequest.HttpServerRequest
      const handle = HttpEffect.toWebHandlerWith<A, Needs, Given>(app)(
        Effect.gen(function* () {
          const request = Option.getOrThrow(yield* CurrentRequest)
          const held = [yield* Incoming, request] as const
          yield* Effect.acquireRelease(
            Effect.sync(() => open.add(held)),
            () => Effect.sync(() => open.delete(held)),
          )
          const local = yield* requestContext(request, yield* Effect.scope, memo, cache, services)
          const context = Context.merge(yield* Effect.context<Needs>(), local)
          // Built services and the application supply exactly what the request layer excludes from R.
          return yield* Effect.provide(dispatch, context as Context.Context<R | Needs>)
        }).pipe(Effect.interruptible),
      )
      return Effect.fnUntraced(function* (incoming: Request) {
        const request = new Request(incoming, { signal: AbortSignal.any([incoming.signal, shutdown.signal]) })
        const headers = yield* collectHeaders
        const context = Context.make(ResponseHeaders, headers.service).pipe(
          Context.add(Incoming, incoming),
          Context.add(CurrentRequest, Option.some(request)),
        )
        const response = yield* Effect.promise(() => handle(request, context))
        yield* headers.writeTo(response.headers)
        return response
      })
    }),
  )
