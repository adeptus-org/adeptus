import { Boolean as Bool, Clock, Context, Effect, Option } from "effect"
import { FetchHttpClient, type HttpClientResponse } from "effect/http"
import * as FetchStatus from "../core/inspector/FetchStatus"
import type { Fetch } from "../core/query/Types"
import { lifetimeHeader, restrictLifetime } from "../core/query/RemoteLifetime"

/** FetchHttpClient supplies its own signal after applying RequestInit. Join it
 * with the read's signal at the actual Fetch boundary, preserving user layers,
 * including custom transports. Workers need the default cache option omitted. */
export const withFetchOptions = <A, E, R>(ctx: Pick<Fetch, "signal" | "cache">, call: Effect.Effect<A, E, R>) =>
  Effect.contextWith((services: Context.Context<never>) => {
    const send = Context.getOrUndefined(services, FetchHttpClient.Fetch) ?? globalThis.fetch
    const transport: typeof fetch = (input, init) => send(input, {
      ...init,
      ...Bool.match(ctx.cache === "default" || init?.cache === "no-store", {
        onTrue: () => ({}),
        onFalse: () => ({ cache: ctx.cache }),
      }),
      signal: AbortSignal.any([ctx.signal, ...Option.toArray(Option.fromNullishOr(init?.signal))]),
    })
    return Effect.provideService(call, FetchHttpClient.Fetch, FetchStatus.bind(services, FetchHttpClient.Fetch, transport))
  })

/** Use a generated HttpApiClient call with responseMode "decoded-and-response"
 * inside a query. Plain APIs contribute HTTP freshness. Router reads carry the
 * remaining lifetime of their dependencies independently of HTTP revalidation. */
export const fromHttpApi = /*#__PURE__*/ Effect.fnUntraced(function*<A, E, R>(
  ctx: Fetch,
  call: Effect.Effect<readonly [A, HttpClientResponse.HttpClientResponse], E, R>,
) {
  const started = yield* Clock.currentTimeNanos
  const [data, response] = yield* withFetchOptions(ctx, call)
  const headers = new Headers(response.headers)
  yield* Bool.match(headers.has(lifetimeHeader), {
    onTrue: () => restrictLifetime(headers, started),
    onFalse: () => Effect.sync(() => ctx.respond(headers)),
  })
  return data
})
