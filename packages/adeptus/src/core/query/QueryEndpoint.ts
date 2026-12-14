import { Boolean as Bool, Clock, Effect, Layer, Match, Predicate, Schema } from "effect"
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

// Keep the argument codec and its fetcher together when an array contains
// queries with different arguments and result types.
export const bindQuery = Symbol("adeptus/query/bind")
export interface Bindable<E, R> {
  readonly query: { readonly fetcher: Effect.Effect<Fetcher<never, unknown, E, R>, never, R> }
  readonly path: `/${string}`
  readonly [bindQuery]: <T>(bind: <Args, A, Error extends E>(source: Source<Args, A, Error, R, R>) => T) => T
}

const clientLayer = Symbol("adeptus/query/client")
export interface ClientEndpoint<R> {
  readonly [clientLayer]: () => Layer.Layer<R>
  readonly query: { readonly definition: { readonly name: string } }
}

/** Provide the browser fetchers for a list of Query.Service endpoints. */
export function client<const Q extends ReadonlyArray<ClientEndpoint<never>>>(
  endpoints: Q,
): Layer.Layer<Layer.Success<ReturnType<Q[number][typeof clientLayer]>>>
export function client(endpoints: ReadonlyArray<ClientEndpoint<never>>) {
  const names = new Set<string>()
  const layers = endpoints.map(endpoint => {
    const { name } = endpoint.query.definition
    if (names.has(name)) throw new InvalidDeclaration({ api: "Query.endpoint", reason: "duplicate-binding", subject: name })
    names.add(name)
    // Untyped callers (the generated browser entry) can pass a Query.define endpoint.
    if (!Predicate.isFunction(endpoint[clientLayer])) {
      throw new InvalidDeclaration({ api: "Query.endpoint", reason: "not-a-service", subject: name })
    }
    return endpoint[clientLayer]()
  })
  return Layer.mergeAll(Layer.empty, ...layers)
}

interface Options<E> {
  readonly path: `/${string}`
  readonly onTransportError: (cause: unknown) => NoInfer<E>
}

type ToLayer<Args, A, E, Acquire> = (fetch: Fetcher<Args, A, E>) => Layer.Layer<Acquire>

/** Mount the returned fetcher in the browser and expose its query with
 * queryRoute on the server. Both sides use the same argument and result codecs.
 * The endpoint path is an absolute path on the app's own origin. */
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run> & { readonly toLayer: ToLayer<Args, A, E, Acquire> },
  options: Options<E>,
): Endpoint<Args, A, E, Acquire, Run> & Bindable<E, Acquire | Run> & ClientEndpoint<Acquire>
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run>,
  options: Options<E>,
): Endpoint<Args, A, E, Acquire, Run> & Bindable<E, Acquire | Run>
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run> & { readonly toLayer?: ToLayer<Args, A, E, Acquire> },
  options: Options<E>,
) {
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
  const fetcher: Fetcher<Args, A, E> = Effect.fnUntraced(function*(args, ctx) {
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
        Effect.tap(() => restrictLifetime(response.headers, started)),
        Effect.mapError(onTransportError)),
    })
  })
  const toLayer = query.toLayer
  const binding = { path, query, [bindQuery]: bind => bind(query) } satisfies Bindable<E, Acquire | Run>
  return {
    ...binding, fetch: fetcher,
    ...(toLayer && { [clientLayer]: () => toLayer(fetcher) }),
  }
}
