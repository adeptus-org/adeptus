import { Boolean as Bool, Clock, Effect, Layer, Match, Predicate, Schema } from "effect"
import * as FetchStatus from "../inspector/FetchStatus"
import { queryHeader, timingFrom } from "../journal/ActionTiming"
import { RouterJournal } from "../journal/Journal"
import { currentOperation } from "../journal/OperationContext"
import { InvalidDeclaration } from "../errors"
import { holdsRedacted } from "../redacted"
import type { Fetcher, Source } from "./Types"
import { restrictLifetime } from "./RemoteLifetime"

/** A query served over HTTP at `path`: the browser's `fetch` for it, and the query a
 * server answers it with (`queryRoute`). What `Query.endpoint` returns.
 *
 * @since 0.1.0
 * @category Data
 */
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

/** Provides the browser's fetchers for a list of `Query.Service` endpoints, each
 * reading its query from its path. Throws `InvalidDeclaration` for an endpoint of a
 * `Query.define` query, which has no Layer to provide.
 *
 * @since 0.1.0
 * @category Data
 */
export function client<const Q extends ReadonlyArray<ClientEndpoint<never>>>(
  endpoints: Q,
): Layer.Layer<Layer.Success<ReturnType<Q[number][typeof clientLayer]>>>
export function client(endpoints: ReadonlyArray<ClientEndpoint<never>>) {
  const names = new Set<string>()
  const layers = endpoints.map((endpoint) => {
    const { name } = endpoint.query.definition
    if (names.has(name))
      throw new InvalidDeclaration({ api: "Query.endpoint", reason: "duplicate-binding", subject: name })
    names.add(name)
    // Untyped callers (the generated browser entry) can pass a Query.define endpoint.
    if (!Predicate.isFunction(endpoint[clientLayer])) {
      throw new InvalidDeclaration({ api: "Query.endpoint", reason: "not-a-service", subject: name })
    }
    return endpoint[clientLayer]()
  })
  return Layer.mergeAll(Layer.empty, ...layers)
}

/** The endpoint could not be reached, or what it answered could not be read: what an
 * endpoint fails with when it names no `onTransportError`. A query whose `error`
 * includes it (`error: Schema.Union([NotFound, Query.TransportError])`, or `error:
 * Query.TransportError` alone) can be an endpoint with only its `path`.
 *
 * @since 0.2.0
 * @category Data
 */
export class TransportError
  extends /*#__PURE__*/ Schema.TaggedError<TransportError>()("QueryTransportError", {
    path: Schema.String,
    message: Schema.String,
  }) {}

interface Options<E> {
  readonly path: `/${string}`
  readonly onTransportError: (cause: unknown) => NoInfer<E>
}

/** Only the path: for a query whose error includes `TransportError`. */
interface PathOnly {
  readonly path: `/${string}`
}

/** What an endpoint of a query with this error takes: a query that declares
 * `TransportError` may leave out how a transport failure becomes its error. */
type OptionsFor<E> = [TransportError] extends [E] ? PathOnly | Options<E> : Options<E>

type ToLayer<Args, A, E, Acquire> = (fetch: Fetcher<Args, A, E>) => Layer.Layer<Acquire>

/** A query served at `path`: mount the returned `fetch` in the browser, and expose the
 * query with `queryRoute` on the server. Both sides use the same argument and result
 * codecs. The path is absolute, on the app's own origin.
 *
 * @example
 * ```ts
 * import { Query } from "@adeptus/core"
 * import { queryRoute } from "@adeptus/core/server/http"
 * import { Effect, Schema } from "effect"
 *
 * export class Title extends Query.Service<Title>()("app/Title", {
 *   success: Schema.String,
 *   error: Schema.String,
 * }) {}
 *
 * export const endpoint = Query.endpoint(Title, {
 *   path: "/_data/title",
 *   onTransportError: () => "Title unavailable",
 * })
 * export const server = Title.toLayer(() => Effect.succeed("Home"))
 * export const client = Title.toLayer(endpoint.fetch)
 * export const http = queryRoute(endpoint)
 * ```
 *
 * @since 0.1.0
 * @category Data
 */
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run> & { readonly toLayer: ToLayer<Args, A, E, Acquire> },
  options: OptionsFor<E>,
): Endpoint<Args, A, E, Acquire, Run> & Bindable<E, Acquire | Run> & ClientEndpoint<Acquire>
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E, Acquire, Run>,
  options: OptionsFor<E>,
): Endpoint<Args, A, E, Acquire, Run> & Bindable<E, Acquire | Run>
// The overloads take a path alone only for a query whose error includes TransportError.
export function endpoint<Args, A, E, Acquire, Run>(
  query: Source<Args, A, E | TransportError, Acquire, Run> & {
    readonly toLayer?: ToLayer<Args, A, E | TransportError, Acquire>
  },
  options: Options<E> | PathOnly,
) {
  const { path } = options
  const onTransportError = (cause: unknown): E | TransportError =>
    "onTransportError" in options
      ? options.onTransportError(cause)
      : new TransportError({ path, message: `The query endpoint ${path} could not be read: ${String(cause)}` })
  // Query arguments travel in the search string. Never register a dynamic
  // pattern or a wildcard with the HTTP router for one of these static paths.
  const url = URL.parse(path, "https://app.invalid")
  Match.value(path).pipe(
    Match.when(
      (p) => !p.startsWith("/") || url?.origin !== "https://app.invalid" || url.pathname !== p,
      () => {
        throw new InvalidDeclaration({ api: "Query.endpoint", reason: "path-not-same-origin", subject: path })
      },
    ),
    Match.when(
      (p) => /[:*]/.test(p),
      () => {
        throw new InvalidDeclaration({ api: "Query.endpoint", reason: "path-not-static", subject: path })
      },
    ),
    Match.when(
      () => [query.args, query.success, query.error].some(holdsRedacted),
      () => {
        throw new InvalidDeclaration({ api: "Query.endpoint", reason: "redacted-schema", subject: path })
      },
    ),
    Match.orElse(() => undefined),
  )
  const argsJson = Schema.fromJsonString(Schema.toCodecJson(query.args))
  const successJson = Schema.fromJsonString(Schema.toCodecJson(query.success))
  const errorJson = Schema.fromJsonString(Schema.toCodecJson(query.error))
  const fetcher: Fetcher<Args, A, E | TransportError> = Effect.fnUntraced(function* (args, ctx) {
    const encoded = yield* Schema.encodeEffect(argsJson)(args).pipe(Effect.mapError(onTransportError))
    const url = path + "?" + new URLSearchParams({ args: encoded })
    const send = FetchStatus.observe(yield* Effect.context<never>(), fetch)
    const journal = yield* RouterJournal
    const measure = journal.enabled && journal.queryTimings === true
    const started = yield* Clock.monotonicTimeNanos
    const { response, body } = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await send(url, {
          headers: { accept: "application/json", ...(measure && { [queryHeader]: "1" }) },
          method: "GET",
          mode: "same-origin",
          credentials: "same-origin",
          redirect: "error",
          cache: ctx.cache,
          signal: AbortSignal.any([ctx.signal, signal]),
        })
        return { response, body: await response.text() }
      },
      catch: onTransportError,
    })
    const timing = measure && timingFrom(response.headers.get(queryHeader))
    if (timing) {
      // Anchor the relative offsets at receipt, without comparing server and client clocks.
      const at = yield* Clock.currentTimeMillis
      const operation = currentOperation()
      const record = (stage: string, millis: number, end: number) =>
        journal.record({
          _tag: "RouterPhaseRecorded",
          phase: "query",
          origin: "server",
          seq: 0,
          ...operation,
          label: `${path} ${stage}`,
          millis,
          at: end,
        })
      for (const part of timing.phases)
        record(part.phase, part.durationMs, at - timing.totalMs + part.startMs + part.durationMs)
      record("total", timing.totalMs, at)
    }
    return yield* Bool.match(response.ok, {
      onFalse: () =>
        Schema.decodeUnknownEffect(errorJson)(body).pipe(
          Effect.mapError(onTransportError),
          Effect.flatMap(Effect.fail),
        ),
      onTrue: () =>
        Schema.decodeUnknownEffect(successJson)(body).pipe(
          Effect.tap(() => restrictLifetime(response.headers, started)),
          Effect.mapError(onTransportError),
        ),
    })
  })
  const toLayer = query.toLayer
  const binding = { path, query, [bindQuery]: (bind) => bind(query) } satisfies Bindable<
    E | TransportError,
    Acquire | Run
  >
  return {
    ...binding,
    fetch: fetcher,
    ...(toLayer && { [clientLayer]: () => toLayer(fetcher) }),
  }
}
