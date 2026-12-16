import { Boolean as Bool, Clock, Context, Effect, Option } from "effect"
import { FetchHttpClient, type HttpClientResponse } from "effect/http"
import * as FetchStatus from "../inspector/FetchStatus"
import type { Fetch } from "./Types"
import { lifetimeHeader, restrictLifetime } from "./RemoteLifetime"

/**
 * Runs an Effect HTTP client call inside a query's fetcher with the read's signal and
 * cache mode, so the router can cancel it and ask the HTTP cache to revalidate.
 *
 * FetchHttpClient supplies its own signal after applying RequestInit. Join it
 * with the read's signal at the actual Fetch boundary, preserving user layers,
 * including custom transports. Workers need the default cache option omitted.
 *
 * @since 0.2.0
 * @category Data
 */
export const withFetchOptions = <A, E, R>(ctx: Pick<Fetch, "signal" | "cache">, call: Effect.Effect<A, E, R>) =>
  Effect.contextWith((services: Context.Context<never>) => {
    // The runtime's own `fetch` when no layer gives one, read now (as FetchHttpClient
    // does): the reference's default is the `fetch` of when it was first read.
    const send = Context.getOrUndefined(services, FetchHttpClient.Fetch) ?? globalThis.fetch
    const transport: typeof fetch = (input, init) =>
      send(input, {
        ...init,
        ...Bool.match(ctx.cache === "default" || init?.cache === "no-store", {
          onTrue: () => ({}),
          onFalse: () => ({ cache: ctx.cache }),
        }),
        signal: AbortSignal.any([ctx.signal, ...Option.toArray(Option.fromNullishOr(init?.signal))]),
      })
    return Effect.provideService(
      call,
      FetchHttpClient.Fetch,
      FetchStatus.bind(services, FetchHttpClient.Fetch, transport),
    )
  })

/**
 * Use a generated HttpApiClient call with responseMode "decoded-and-response"
 * inside a query. Plain APIs contribute HTTP freshness. Router reads carry the
 * remaining lifetime of their dependencies independently of HTTP revalidation.
 *
 * @since 0.2.0
 * @category Data
 */
export const fromHttpApi = /*#__PURE__*/ Effect.fnUntraced(function* <A, E, R>(
  ctx: Fetch,
  call: Effect.Effect<readonly [A, HttpClientResponse.HttpClientResponse], E, R>,
) {
  const started = yield* Clock.monotonicTimeNanos
  const [data, response] = yield* withFetchOptions(ctx, call)
  const headers = new Headers(response.headers)
  yield* Bool.match(headers.has(lifetimeHeader), {
    onTrue: () => restrictLifetime(headers, started),
    onFalse: () => Effect.sync(() => ctx.respond(headers)),
  })
  return data
})
