import { Clock, Effect, Option, Schema } from "effect"
import { InvalidDeclaration } from "../errors"
import { holdsRedacted } from "../redacted"
import type { Fetcher, Source } from "./Types"
import { Lifetime } from "../cache/CacheContract"
import { Seconds } from "../cache/Freshness"

export const lifetimeHeader = "x-router-lifetime"
export const lifetimeJson = Schema.fromJsonString(Schema.toCodecJson(Schema.NullOr(Lifetime)))

export interface Endpoint<Args, A, E, Acquire, Run> {
  readonly path: string
  readonly query: Source<Args, A, E, Acquire, Run>
  readonly fetch: Fetcher<Args, A, E>
}

/** Mount the returned fetcher in the browser and expose its query with
 * queryHandler on the server. Both sides use the same argument and result codecs.
 * The endpoint path is an absolute path on the app's own origin. */
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run>,
  options: { readonly path: string; readonly onTransportError: (cause: unknown) => NoInfer<E> },
): Endpoint<Args, A, E, Acquire, Run> {
  const { path, onTransportError } = options
  const url = new URL(path, "https://app.invalid")
  if (!path.startsWith("/") || url.origin !== "https://app.invalid" || url.pathname !== path) {
    throw new InvalidDeclaration({ api: "Query.endpoint", reason: "path-not-same-origin", subject: path })
  }
  if ([query.args, query.success, query.error].some(holdsRedacted)) {
    throw new InvalidDeclaration({ api: "Query.endpoint", reason: "redacted-schema", subject: path })
  }
  const argsJson = Schema.fromJsonString(Schema.toCodecJson(query.args))
  const successJson = Schema.fromJsonString(Schema.toCodecJson(query.success))
  const errorJson = Schema.fromJsonString(Schema.toCodecJson(query.error))
  return {
    query, path,
    fetch: Effect.fnUntraced(function*(args, ctx) {
      const encoded = yield* Schema.encodeEffect(argsJson)(args).pipe(Effect.mapError(onTransportError))
      const url = path + "?" + new URLSearchParams({ args: encoded })
      const started = yield* Clock.currentTimeNanos
      const { response, body } = yield* Effect.tryPromise({
        try: async (signal) => {
          const response = await fetch(url, {
            headers: { accept: "application/json" }, method: "GET", mode: "same-origin",
            credentials: "same-origin", redirect: "error", cache: ctx.cache, signal: AbortSignal.any([ctx.signal, signal]),
          })
          return { response, body: await response.text() }
        },
        catch: onTransportError,
      })
      if (!response.ok) {
        const error = yield* Schema.decodeUnknownEffect(errorJson)(body).pipe(Effect.mapError(onTransportError))
        return yield* Effect.fail(error)
      }
      const data = yield* Schema.decodeUnknownEffect(successJson)(body).pipe(Effect.mapError(onTransportError))
      const lifetime = yield* Schema.decodeUnknownEffect(lifetimeJson)(response.headers.get(lifetimeHeader)).pipe(Effect.mapError(onTransportError))
      // Subtract the elapsed request time conservatively; clocks on the two hosts
      // need not agree. HTTP intermediaries may already have held this response.
      // `Age` is delta-seconds (RFC 9111 §5.1): anything else is read as no age.
      const age = Option.getOrElse(Schema.decodeUnknownOption(Seconds)(response.headers.get("age")), () => 0) * 1000
      const elapsed = Number((yield* Clock.currentTimeNanos) - started) / 1_000_000 + age
      const fresh = Math.max(0, (lifetime?.freshFor ?? 0) - elapsed)
      ctx.respond.restrict?.(lifetime === null
        ? { freshFor: 0, staleFor: 0, keep: false }
        : { freshFor: fresh, staleFor: lifetime.usableFor === null ? Infinity : Math.max(0, lifetime.usableFor - elapsed - fresh), keep: true })
      return data
    }),
  }
}
