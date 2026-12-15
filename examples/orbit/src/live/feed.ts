import { Clock, Context, Effect, Layer, Option, Schedule, Schema, Stream } from "effect"
import { HttpRouter } from "effect/http"
import { eventRoute, type EventRequest } from "@adeptus/core/server/http"
import { eventsPath, type Frame } from "./protocol"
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

/** A console's frames: the tail it missed (after the browser's `Last-Event-ID`, or the
 * `after` it first asked from), then each live one. */
const framesFor = ({ request, lastEventId }: EventRequest) =>
  Effect.gen(function* () {
    const asked = new URL(request.url, "http://orbit").searchParams.get("after") ?? undefined
    const after = Option.getOrElse(cursor(Option.getOrElse(lastEventId, () => asked)), () => 0)
    const now = yield* second
    const live = yield* TelemetryFeed
    return Stream.fromIterable(catchUp(after, now)).pipe(
      Stream.concat(Stream.filter(live, (frame) => frame.sequence > now)),
      Stream.map((frame) => ({ id: String(frame.sequence), data: JSON.stringify(frame) })),
    )
  })

/** The telemetry feed as a `text/event-stream` route, on any host the server entry runs on. */
export const telemetryRoute = eventRoute(eventsPath, (opened) => Stream.unwrap(framesFor(opened))).pipe(
  HttpRouter.provideRequest(TelemetryFeed.layer),
)
