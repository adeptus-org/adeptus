import { Clock, Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import type { Sensor, TraceRead, TraceReport } from "./model"

// Only work done for the original document belongs here. Subsequent HTTP
// reads use the silent layer, even when their URL and parameters are identical.
type Finish = (sensor: Sensor, started: bigint, outcome: TraceRead["outcome"]) => Effect.Effect<void>
class Recorder extends Context.Service<Recorder, Finish>()("orbit/Recorder") {}
export const silent = Layer.succeed(Recorder, () => Effect.void)

export const measure =
  (sensor: Sensor) =>
  <A, E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const record = yield* Recorder
      const start = yield* Clock.monotonicTimeNanos
      return yield* read.pipe(
        Effect.tap(() => record(sensor, start, "success")),
        Effect.tapError(() => record(sensor, start, "failure")),
      )
    })

const limit = 128
const lifetime = Duration.toNanosUnsafe("2 minutes")
const uncached = { headers: { "cache-control": "private, no-store" } }
const missing = () => HttpServerResponse.empty({ status: 404, ...uncached })
const path = HttpRouter.schemaPathParams(Schema.Struct({ id: Schema.String.check(Schema.isUUID()) }))

/** Shared by render and the read-only HTTP probe of this server instance.
 * Opaque per-document handles let two tabs load the same URL simultaneously.
 * No readings, errors, headers, search params or wall-clock timestamps are retained.
 */
export const createTraces = () => {
  const reports = new Map<string, { started: bigint; reads: TraceRead[] }>()
  const prune = (now: bigint) => {
    for (const [key, entry] of reports) {
      if (now - entry.started < lifetime) break
      reports.delete(key)
    }
  }

  const document = Effect.fn("Orbit.trace.document")(function* (request: Request, template: string) {
    if (new URL(request.url).pathname !== "/streaming")
      return { template, layer: silent, timing: Option.none<string>() }
    const started = yield* Clock.monotonicTimeNanos
    const id = crypto.randomUUID()
    const reads: TraceRead[] = []
    prune(started)
    const oldest = reports.keys().next()
    if (reports.size >= limit && !oldest.done) reports.delete(oldest.value)
    reports.set(id, { started, reads })
    const relative = (time: bigint) => Number((time - started) / 1_000_000n)
    const layer = Layer.succeed(Recorder, (sensor, start, outcome) =>
      Effect.map(Clock.monotonicTimeNanos, (end) => {
        reads.push({ sensor, start: relative(start), end: relative(end), outcome })
      }),
    )
    const meta = '<meta name="orbit-trace" content="' + id + '">'
    // The meta tag serves the inline early observer. The browser module reads the same
    // handle from the document's Server-Timing entry.
    return {
      template: template.replace("</head>", meta + "</head>"),
      layer,
      timing: Option.some('orbit-trace;desc="' + id + '"'),
    }
  })

  const route = HttpRouter.add(
    "GET",
    "/lab-api/trace/:id",
    Effect.gen(function* () {
      const { id } = yield* path
      prune(yield* Clock.monotonicTimeNanos)
      return Option.match(Option.fromUndefinedOr(reports.get(id)), {
        onNone: missing,
        onSome: ({ reads }) => HttpServerResponse.jsonUnsafe({ reads } satisfies TraceReport, uncached),
      })
    }).pipe(Effect.catch(() => Effect.succeed(missing()))),
  )
  return { document, route }
}
