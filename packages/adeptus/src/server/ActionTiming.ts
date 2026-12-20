import { Array as Arr, Clock, Effect, Option, Schema, Tracer } from "effect"
import { recordedMillis } from "../core/effect/Elapsed"
import { header, limit, Phase, queryHeader, stages, timingFrom, type ServerTiming } from "../core/journal/ActionTiming"

const prefix = "Adeptus.stage."
const isPhase = /*#__PURE__*/ Schema.is(Phase)
const phaseOf = (name: string) =>
  Option.filter(Option.some(name.slice(prefix.length)), (phase) => name.startsWith(prefix) && isPhase(phase))

/** A stage of a request, as a span named by its phase: a fixed vocabulary, so no data
 * of the app's becomes a label. Its timings are read from that span (`timed`). */
export const stage = <A, E, R>(phase: Phase, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.withSpan(effect, prefix + phase, { captureStackTrace: false })

/** An optional nested operation of an action. Only its category and elapsed time can leave the request.
 *
 * @since 0.1.1
 * @category Actions
 */
export const measure = <A, E, R>(
  phase: "database" | "service" | "external",
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => stage(phase, effect)

type Slot = ServerTiming["phases"][number]

/** A span that tells, as it ends, how long its stage took; the rest is the span it wraps. */
class TimedSpan implements Tracer.Span {
  readonly _tag = "Span"
  constructor(
    private readonly span: Tracer.Span,
    private readonly ended: () => void,
  ) {}
  get name() {
    return this.span.name
  }
  get spanId() {
    return this.span.spanId
  }
  get traceId() {
    return this.span.traceId
  }
  get parent() {
    return this.span.parent
  }
  get annotations() {
    return this.span.annotations
  }
  get status() {
    return this.span.status
  }
  get attributes() {
    return this.span.attributes
  }
  get links() {
    return this.span.links
  }
  get sampled() {
    return this.span.sampled
  }
  get kind() {
    return this.span.kind
  }
  end(endTime: bigint, exit: Parameters<Tracer.Span["end"]>[1]) {
    this.ended()
    this.span.end(endTime, exit)
  }
  attribute(key: string, value: unknown) {
    this.span.attribute(key, value)
  }
  event(name: string, startTime: bigint, attributes?: Record<string, unknown>) {
    this.span.event(name, startTime, attributes)
  }
  addLinks(links: ReadonlyArray<Tracer.SpanLink>) {
    this.span.addLinks(links)
  }
}

/**
 * A form's response with the timings of its stages in the `x-adeptus-action-timing`
 * header, read from their spans: each request's own, under the tracer the app gave,
 * whose spans are those it would have had. Only categories and durations, at most
 * `limit` of them, room kept for the built-in stages.
 */
export const timed = /*#__PURE__*/ Effect.fnUntraced(function* <E, R>(
  respond: Effect.Effect<Response, E, R>,
  field: typeof header | typeof queryHeader = header,
) {
  const clock = yield* Clock.Clock
  const inner = yield* Effect.tracer
  const start = clock.monotonicTimeNanosUnsafe()
  // Reserved in start order: parallel operations may end in another.
  const slots: Array<Option.Option<Slot>> = []
  const reserved: Array<Phase> = []
  const tracer = Tracer.make({
    span(options) {
      const span = inner.span(options)
      const phase = Option.filter(phaseOf(options.name), isPhase)
      if (Option.isNone(phase) || slots.length >= limit) return span
      const builtIn = (one: Phase) => stages.some((stage) => stage === one)
      if (!builtIn(phase.value) && reserved.filter((one) => !builtIn(one)).length >= limit - stages.length) return span
      reserved.push(phase.value)
      const index = slots.push(Option.none()) - 1
      // Trace timestamps are absolute. Stage offsets and durations share
      // the request's monotonic clock even when the system time changes.
      const began = clock.monotonicTimeNanosUnsafe()
      return new TimedSpan(span, () => {
        slots[index] = Option.some({
          phase: phase.value,
          startMs: recordedMillis(start, began, 3),
          durationMs: recordedMillis(began, clock.monotonicTimeNanosUnsafe(), 3),
        })
      })
    },
    context: inner.context,
  })
  const response = yield* Effect.withTracer(respond, tracer)
  const value = JSON.stringify({
    totalMs: recordedMillis(start, clock.monotonicTimeNanosUnsafe(), 3),
    phases: Arr.getSomes(slots),
  })
  if (timingFrom(value) !== undefined) {
    // Query responses already require revalidation. Changing them to no-store
    // would disable the router's own cache while measuring it.
    if (field === header) response.headers.set("cache-control", "private, no-store")
    response.headers.set(field, value)
  }
  return response
})

/** Whether a request asks for its timings: a header the dev host keeps only on its own
 * loopback requests, read only by an entry built with `actionTimings`. */
export const asksTimings = (request: Request) => request.headers.get(header) === "1"
