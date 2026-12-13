import { Boolean as Bool, Clock, Effect, Match, Schema } from "effect"
import * as FetchStatus from "../inspector/FetchStatus"
import { InvalidDeclaration } from "../errors"
import { holdsRedacted } from "../redacted"
import type { Fetcher, Source } from "./Types"
import { restrictLifetime } from "./RemoteLifetime"

export interface Endpoint<Args, A, E, Acquire, Run> {
  readonly path: `/${string}`
  readonly query: Source<Args, A, E, Acquire, Run>
  readonly fetch: Fetcher<Args, A, E>
}

/** Mount the returned fetcher in the browser and expose its query with
 * queryRoute on the server. Both sides use the same argument and result codecs.
 * The endpoint path is an absolute path on the app's own origin. */
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run>,
  options: { readonly path: `/${string}`; readonly onTransportError: (cause: unknown) => NoInfer<E> },
): Endpoint<Args, A, E, Acquire, Run> {
  const { path, onTransportError } = options
  // Query arguments travel in the search string. Never register a dynamic
  // pattern or a wildcard with the HTTP router for one of these static paths.
  const url = URL.parse(path, "https://app.invalid")
  Match.value(path).pipe(
    Match.when((p) => !p.startsWith("/") || url?.origin !== "https://app.invalid" || url.pathname !== p,
      () => { throw new InvalidDeclaration({ api: "Query.endpoint", reason: "path-not-same-origin", subject: path }) }),
    Match.when((p) => /[:*]/.test(p),
      () => { throw new InvalidDeclaration({ api: "Query.endpoint", reason: "path-not-static", subject: path }) }),
    Match.when(() => [query.args, query.success, query.error].some(holdsRedacted),
      () => { throw new InvalidDeclaration({ api: "Query.endpoint", reason: "redacted-schema", subject: path }) }),
    Match.orElse(() => undefined),
  )
  const argsJson = Schema.fromJsonString(Schema.toCodecJson(query.args))
  const successJson = Schema.fromJsonString(Schema.toCodecJson(query.success))
  const errorJson = Schema.fromJsonString(Schema.toCodecJson(query.error))
  return {
    query, path,
    fetch: Effect.fnUntraced(function*(args, ctx) {
      const encoded = yield* Schema.encodeEffect(argsJson)(args).pipe(Effect.mapError(onTransportError))
      const url = path + "?" + new URLSearchParams({ args: encoded })
      const send = FetchStatus.observe(yield* Effect.context<never>(), fetch)
      const started = yield* Clock.currentTimeNanos
      const { response, body } = yield* Effect.tryPromise({
        try: async (signal) => {
          const response = await send(url, {
            headers: { accept: "application/json" }, method: "GET", mode: "same-origin",
            credentials: "same-origin", redirect: "error", cache: ctx.cache, signal: AbortSignal.any([ctx.signal, signal]),
          })
          return { response, body: await response.text() }
        },
        catch: onTransportError,
      })
      return yield* Bool.match(response.ok, {
        onFalse: () => Schema.decodeUnknownEffect(errorJson)(body).pipe(
          Effect.mapError(onTransportError), Effect.flatMap(Effect.fail)),
        onTrue: () => Schema.decodeUnknownEffect(successJson)(body).pipe(
          Effect.tap(() => restrictLifetime(ctx.respond, response.headers, started)),
          Effect.mapError(onTransportError)),
      })
    }),
  }
}
