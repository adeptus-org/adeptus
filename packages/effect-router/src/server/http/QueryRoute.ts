import { Boolean as Bool, Cause, Effect, type Layer, Match, Schema } from "effect"
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"
import { read } from "../../core/query/Query"
import type { Endpoint } from "../../core/query/QueryEndpoint"
import type { Ports } from "../../core/store/Store"
import { withRequest } from "../Request"
import { queryFailure, querySuccess } from "./QueryResponse"

const problem = (status: number, message: string, headers?: Record<string, string>) =>
  HttpServerResponse.text(message, { status, headers: { "cache-control": "no-store", ...headers } })

// A signal aborted before handler startup can precede the host's listener.
const clientAbort = Effect.failCauseSync(() => Cause.annotate(Cause.interrupt(), HttpServerError.ClientAbort.annotation))

type RequestNeeds<R> = HttpRouter.Request.From<"Requires", Exclude<R, Ports | HttpRouter.Provided>>

/** Register a read with Effect's HttpRouter. The route requires its query
 * services in the request context. Each invocation runs with a private Store. */
export function queryRoute<Args, A, E, Acquire, Run>(
  endpoint: Endpoint<Args, A, E, Acquire, Run>,
  options: { readonly status?: (error: NoInfer<E>) => number } = {},
): Layer.Layer<never, never, HttpRouter.HttpRouter | RequestNeeds<Acquire | Run>> {
  const { query } = endpoint
  const params = HttpServerRequest.schemaSearchParams(Schema.Struct({
    args: Schema.fromJsonString(Schema.toCodecJson(query.args)),
  }))
  const encodeValue = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.success)))
  const encodeError = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.error)))
  const checkError = Schema.decodeUnknownEffect(Schema.toType(query.error))

  const serve = Effect.fnUntraced(function*(request: Request, args: Args) {
    const fetch = yield* query.fetcher
    return yield* read(query.definition, args, fetch, { force: false, signal: request.signal }).pipe(
      Effect.matchEffect({
        onFailure: error => Effect.gen(function*() {
          const checked = yield* checkError(error)
          return queryFailure(yield* encodeError(checked), options.status?.(checked))
        }),
        onSuccess: result => Effect.gen(function*() {
          const body = yield* encodeValue(result.data)
          return yield* querySuccess(body, result, request.headers.get("if-none-match"))
        }),
      }),
    )
  })

  const handle = Effect.fnUntraced(function*(incoming: HttpServerRequest.HttpServerRequest) {
    const request = yield* HttpServerRequest.toWeb(incoming)
    yield* Effect.when(clientAbort, Effect.succeed(request.signal.aborted))
    return yield* withRequest(request, Effect.matchEffect(params, {
      onFailure: () => Effect.succeed(problem(400, "Invalid query arguments")),
      onSuccess: ({ args }) => serve(request, args),
    }))
  }, Effect.orDie, Effect.catchCause(cause => Bool.match(Cause.hasInterruptsOnly(cause), {
    onTrue: () => Effect.failCause(cause),
    onFalse: () => Effect.as(Effect.logError(cause), problem(500, "Query failed")),
  })))

  return HttpRouter.add("*", endpoint.path, incoming => Match.value(incoming.method).pipe(
    Match.whenOr("GET", "HEAD", () => handle(incoming)),
    Match.orElse(() => Effect.succeed(problem(405, "Method not allowed", { allow: "GET, HEAD" }))),
  ))
}
