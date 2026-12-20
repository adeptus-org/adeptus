import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Stream } from "effect"
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { eventsPath, Frame } from "./protocol"
import { frameAt } from "./telemetry"

const cursor = Schema.decodeUnknownOption(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
)
const replayLimit = 12

// A deterministic source lets us reconstruct a bounded tail without retaining
// samples or running a timer when the last listener has left.
export const catchUp = (after: number, now: number): ReadonlyArray<Frame> => {
  if (after === 0 || after > now) return [frameAt(now, false)]
  const count = Math.min(replayLimit, now - after)
  return Array.from({ length: count }, (_, i) => frameAt(now - count + i + 1, true))
}

const second = Effect.map(Clock.currentTimeMillis, (at) => Math.floor(at / 1000))

/** The live frames, one a second, shared by every console: the clock runs from the
 * first reader to the last. A slow reader skips frames rather than holding others back. */
export class TelemetryFeed extends Context.Service<TelemetryFeed, Stream.Stream<Frame>>()("orbit/live/TelemetryFeed") {
  static readonly layer = Layer.effect(
    TelemetryFeed,
    Stream.fromEffectSchedule(second, Schedule.spaced("1 second")).pipe(
      Stream.changes,
      Stream.map((sequence) => frameAt(sequence, false)),
      Stream.share({ capacity: 16, strategy: "sliding" }),
    ),
  )
}

const frames = HttpApiEndpoint.get("frames", eventsPath, {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literal("message"), data: Schema.fromJsonString(Frame) }),
    keepAlive: "15 seconds",
  }),
})
const api = HttpApi.make("orbit").add(HttpApiGroup.make("telemetry").add(frames))

// Acquire the shared source once. Each listener resumes from its own cursor.
const handlers = HttpApiBuilder.group(api, "telemetry", (handlers) =>
  Effect.gen(function* () {
    const live = yield* TelemetryFeed
    return handlers.handle("frames", ({ request }) =>
      Effect.gen(function* () {
        const asked = new URL(request.url, "http://orbit").searchParams.get("after")
        const after = Option.getOrElse(cursor(request.headers["last-event-id"] ?? asked), () => 0)
        const now = yield* second
        return Stream.fromIterable(catchUp(after, now)).pipe(
          Stream.concat(Stream.filter(live, (frame) => frame.sequence > now)),
          Stream.map((frame) => ({ id: String(frame.sequence), event: "message" as const, data: frame })),
        )
      }),
    )
  }),
).pipe(Layer.provide(TelemetryFeed.layer))

const liveHeaders = HttpRouter.middleware((app) =>
  Effect.map(
    app,
    HttpServerResponse.setHeaders({
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    }),
  ),
).layer

export const telemetryRoute = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(liveHeaders),
)
