import { Boolean as Bool, Cause, Effect, type Layer, Match, Option, Schema } from "effect"
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"
import { declaredStatus, UNANNOTATED_STATUS } from "../../core/ErrorStatus"
import { read } from "../../core/query/Read"
import type { Source } from "../../core/query/Query"
import type { Endpoint } from "../../core/query/QueryEndpoint"
import type { Ports } from "../../core/store/Store"
import { stage } from "../ActionTiming"
import { withRequest } from "../Request"
import { queryFailure, querySuccess } from "./QueryResponse"

const problem = (status: number, message: string, headers?: Record<string, string>) =>
  HttpServerResponse.text(message, { status, headers: { "cache-control": "no-store", ...headers } })

// A signal aborted before handler startup can precede the host's listener.
const clientAbort = /*#__PURE__*/ Effect.failCauseSync(() =>
  Cause.annotate(Cause.interrupt(), HttpServerError.ClientAbort.annotation),
)

type RequestNeeds<R> = HttpRouter.Request.From<"Requires", Exclude<R, Ports | HttpRouter.Provided>>

const methodNotAllowed = () => problem(405, "Method not allowed", { allow: "GET, HEAD" })

/** Both adapters use the same argument validation, fetch and HTTP representation. */
function queryResponse<Args, A, E, Acquire, Run>(query: Source<Args, A, E, Acquire, Run>) {
  const params = HttpServerRequest.schemaSearchParams(
    Schema.Struct({
      args: Schema.fromJsonString(Schema.toCodecJson(query.args)),
    }),
  )
  const encodeValue = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.success)))
  const encodeError = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.error)))
  const checkError = Schema.decodeUnknownEffect(Schema.toType(query.error))

  const serve = Effect.fnUntraced(function* (request: Request, args: Args) {
    const fetch = yield* query.fetcher
    return yield* stage("handler", read(query.definition, args, fetch, { force: false, signal: request.signal })).pipe(
      Effect.matchEffect({
        onFailure: (error) =>
          stage(
            "encode",
            Effect.gen(function* () {
              const checked = yield* checkError(error)
              const status = Option.getOrElse(declaredStatus(query.error, checked), () => UNANNOTATED_STATUS)
              return queryFailure(yield* encodeError(checked), status)
            }),
          ),
        onSuccess: (result) =>
          stage(
            "encode",
            Effect.gen(function* () {
              const body = yield* encodeValue(result.data)
              return yield* querySuccess(body, result, request.headers.get("if-none-match"))
            }),
          ),
      }),
    )
  })

  return (request: Request) =>
    Effect.matchEffect(stage("validation", params), {
      onFailure: () => Effect.succeed(problem(400, "Invalid query arguments")),
      onSuccess: ({ args }) => serve(request, args),
    })
}

/**
 * Who may read an endpoint, decided before its arguments are decoded or its query
 * runs. An endpoint has no route, so no route guard runs for it: this is its guard.
 * A typed failure refuses the read with 403, as a guard's refusal does; a defect is
 * a 500. It can use the request's services (`CurrentRequest`, a session).
 *
 * @since 0.2.0
 * @category HTTP
 */
export type Authorize<R> = (request: Request) => Effect.Effect<void, unknown, R>

const guarded =
  <A, E, R, AR>(
    authorize: Authorize<AR> | undefined,
    respond: (request: Request) => Effect.Effect<A, E, R>,
    refused: () => A,
  ) =>
  (request: Request): Effect.Effect<A, E, R | AR> =>
    authorize === undefined
      ? respond(request)
      : stage("guard", authorize(request)).pipe(
          Effect.matchEffect({ onFailure: () => Effect.succeed(refused()), onSuccess: () => respond(request) }),
        )

/** A server entry has already built the request's private store and scope. */
export function queryHandler<Args, A, E, R, AR = never>(query: Source<Args, A, E, R, R>, authorize?: Authorize<AR>) {
  const respond = guarded(authorize, queryResponse(query), () => problem(403, "Access denied"))
  return (request: Request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return Effect.succeed(HttpServerResponse.toWeb(methodNotAllowed()))
    }
    return respond(request).pipe(
      Effect.provideService(
        HttpServerRequest.ParsedSearchParams,
        HttpServerRequest.searchParamsFromURL(new URL(request.url)),
      ),
      Effect.map((response) => HttpServerResponse.toWeb(response, { withoutBody: request.method === "HEAD" })),
    )
  }
}

/** Register a read with Effect's HttpRouter. The route requires its query
 * services in the request context. Each invocation runs with a private Store.
 * A declared error answers with its schema's `httpApiStatus` annotation, or 422
 * without one; any other failure is a 500.
 *
 * @since 0.1.0
 * @category HTTP
 */
export function queryRoute<Args, A, E, Acquire, Run, AR = never>(
  endpoint: Endpoint<Args, A, E, Acquire, Run>,
  options: {
    /** Refuse the read with 403 before it runs. See `Authorize`. */
    readonly authorize?: Authorize<AR>
  } = {},
): Layer.Layer<never, never, HttpRouter.HttpRouter | RequestNeeds<Acquire | Run | AR>> {
  const respond = guarded(options.authorize, queryResponse(endpoint.query), () => problem(403, "Access denied"))
  const handle = Effect.fnUntraced(
    function* (incoming: HttpServerRequest.HttpServerRequest) {
      const request = yield* HttpServerRequest.toWeb(incoming)
      yield* Effect.when(clientAbort, Effect.succeed(request.signal.aborted))
      return yield* withRequest(request, respond(request))
    },
    Effect.orDie,
    Effect.catchCause((cause) =>
      Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.failCause(cause),
        onFalse: () => Effect.as(Effect.logError(cause), problem(500, "Query failed")),
      }),
    ),
  )

  return HttpRouter.add("*", endpoint.path, (incoming) =>
    Match.value(incoming.method).pipe(
      Match.whenOr("GET", "HEAD", () => handle(incoming)),
      Match.orElse(() => Effect.succeed(methodNotAllowed())),
    ),
  )
}
