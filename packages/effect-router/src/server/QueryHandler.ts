import { Cause, Clock, Effect, Option, Schema } from "effect"
import { remainingAt } from "../core/store/Store"
import { read } from "../core/query/Query"
import { lifetimeHeader, lifetimeJson, type Endpoint } from "../core/query/QueryEndpoint"
import { runRequest } from "./Request"
import { IfNoneMatch, listed } from "./HeaderLists"

const problem = (status: number, message: string, headers?: HeadersInit) =>
  new Response(message, { status, headers: { "cache-control": "no-store", ...headers } })

const validator = (body: string) => Effect.promise(async () => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))
  return '"' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("") + '"'
})

/** Serve one explicitly exposed read. Provide its services per request, including
 * authorization for private values. The fresh Store belongs only to this request.
 * A validator describes the encoded result, independently of upstream validators. */
export function queryHandler<Args, A, E, Acquire, Run>(
  endpoint: Endpoint<Args, A, E, Acquire, Run>,
  options: { readonly status?: (error: NoInfer<E>) => number } = {},
) {
  const { query } = endpoint
  const decodeArgs = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.toCodecJson(query.args)))
  const encodeValue = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.success)))
  const encodeError = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(query.error)))
  return (request: Request) => {
    const url = new URL(request.url)
    if (url.pathname !== endpoint.path) return Effect.succeed(problem(404, "Unknown query"))
    if (request.method !== "GET") return Effect.succeed(problem(405, "Method not allowed", { allow: "GET" }))
    const args = url.searchParams.getAll("args")
    if (args.length !== 1) return Effect.succeed(problem(400, "Invalid query arguments"))
    const work = Effect.gen(function*() {
      const decoded = yield* Effect.option(decodeArgs(args[0]))
      if (Option.isNone(decoded)) return problem(400, "Invalid query arguments")
      const parsed = decoded.value
      const fetch = yield* query.fetcher
      const result = yield* Effect.result(read(query.definition, parsed, fetch, { force: false, signal: request.signal }))
      const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", vary: "Cookie, Authorization" })
      if (result._tag === "Failure") {
        const error = yield* Schema.decodeUnknownEffect(Schema.toType(query.error))(result.failure).pipe(Effect.orDie)
        const body = yield* encodeError(error).pipe(Effect.orDie)
        const status = options.status?.(error) ?? 422
        return new Response(body, { headers, status: status >= 400 && status <= 599 ? status : 422 })
      }
      const got = result.success
      const body = yield* encodeValue(got.data).pipe(Effect.orDie)
      const etag = got.storable ? yield* validator(body) : undefined
      // The time the answer had left as it was read: what its response said, or its
      // query's own time. None for one nobody may keep.
      const now = yield* Clock.currentTimeMillis
      const timing = Option.getOrNull(Option.map(Option.liftPredicate(got, (got) => got.storable), (got) => remainingAt(got.lifetime, got.at, now)))
      headers.set(lifetimeHeader, yield* Schema.encodeEffect(lifetimeJson)(timing).pipe(Effect.orDie))
      if (etag) {
        // HTTP caches revalidate this representation every time; the client's
        // session-aware query store manages its own bounded lifetime.
        headers.set("cache-control", "private, no-cache")
        headers.set("etag", etag)
        const matches = listed(IfNoneMatch, request.headers.get("if-none-match")).some((tag) => tag === etag || tag === "*")
        if (matches) return new Response(null, { headers, status: 304 })
      }
      return new Response(body, { headers })
    })
    return runRequest(request, work).pipe(
      Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.as(Effect.logError(cause), problem(500, "Query failed"))),
    )
  }
}
