import { Clock, Context, Duration, Effect, Layer, Match, Option, Ref, Stream, SubscriptionRef } from "effect"
import { Timeline, type TimelineChange } from "./Timeline"

/**
 * What the panel itself costs the page it inspects, over the last second.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface OverheadReading {
  readonly eventsPerSecond: number
  /** Events the recording keeps. */
  readonly kept: number
  /** About how much the kept events weigh, measured as JSON. */
  readonly keptBytes: number
  /** The mean time the panel took to record a batch, or the last batch's when none came. */
  readonly batchMillis: number
  /** The mean time the panel took to draw its views again after a change, or the last time's. */
  readonly drawMillis: number
}

/** What the meter has counted since its last reading. */
export interface Meter {
  readonly events: number
  readonly batches: number
  readonly millis: number
  readonly lastMillis: number
  readonly kept: number
  readonly bytesPerEvent: number
  readonly draws: number
  readonly drawMillis: number
  readonly lastDrawMillis: number
}

export const initialMeter: Meter = {
  events: 0,
  batches: 0,
  millis: 0,
  lastMillis: 0,
  kept: 0,
  bytesPerEvent: 0,
  draws: 0,
  drawMillis: 0,
  lastDrawMillis: 0,
}

export const idle: OverheadReading = { eventsPerSecond: 0, kept: 0, keptBytes: 0, batchMillis: 0, drawMillis: 0 }

const jsonLength = Option.liftThrowable((value: unknown) => JSON.stringify(value)?.length ?? 0)

// One event per batch is weighed, which keeps the meter's own cost independent of the batch size.
const weigh = (meter: Meter, sample: Option.Option<unknown>) =>
  Option.match(Option.flatMap(sample, jsonLength), {
    onNone: () => meter.bytesPerEvent,
    onSome: (bytes) => (meter.bytesPerEvent === 0 ? bytes : meter.bytesPerEvent * 0.9 + bytes * 0.1),
  })

/** The meter after one change of the recording. */
export const count = (meter: Meter, change: TimelineChange): Meter => {
  const millis = Duration.toMillis(change.took)
  const timed = {
    ...meter,
    batches: meter.batches + 1,
    millis: meter.millis + millis,
    lastMillis: millis,
    kept: change.kept,
  }
  return Match.value(change).pipe(
    Match.tag("Appended", ({ events }) => ({
      ...timed,
      events: meter.events + events.length,
      bytesPerEvent: weigh(meter, Option.fromUndefinedOr(events.at(-1))),
    })),
    Match.tag("Replaced", () => timed),
    Match.exhaustive,
  )
}

/** The meter after the panel drew its views again in `millis`. */
export const drew = (meter: Meter, millis: number): Meter => ({
  ...meter,
  draws: meter.draws + 1,
  drawMillis: meter.drawMillis + millis,
  lastDrawMillis: millis,
})

/** What the meter counted over `elapsedMillis`, and the meter that starts the next reading. */
export const read = (meter: Meter, elapsedMillis: number): readonly [OverheadReading, Meter] => [
  {
    eventsPerSecond: elapsedMillis > 0 ? Math.round((meter.events * 1000) / elapsedMillis) : 0,
    kept: meter.kept,
    keptBytes: Math.round(meter.kept * meter.bytesPerEvent),
    batchMillis: meter.batches > 0 ? meter.millis / meter.batches : meter.lastMillis,
    drawMillis: meter.draws > 0 ? meter.drawMillis / meter.draws : meter.lastDrawMillis,
  },
  { ...meter, events: 0, batches: 0, millis: 0, draws: 0, drawMillis: 0 },
]

const same = (a: OverheadReading, b: OverheadReading) =>
  a.eventsPerSecond === b.eventsPerSecond &&
  a.kept === b.kept &&
  a.keptBytes === b.keptBytes &&
  a.batchMillis === b.batchMillis &&
  a.drawMillis === b.drawMillis

const second = Duration.seconds(1)

const make = Effect.gen(function* () {
  const timeline = yield* Timeline
  const meter = yield* Ref.make(initialMeter)
  const reading = yield* SubscriptionRef.make(idle)
  const changes = yield* timeline.changes
  yield* Effect.forkScoped(
    Stream.runForEach(changes, (change) => Ref.update(meter, (current) => count(current, change))),
  )
  // A reading a second: following it redraws no more often than that, however busy the page.
  const publish = Effect.gen(function* () {
    const next = yield* Ref.modify(meter, (current) => read(current, Duration.toMillis(second)))
    if (!same(next, yield* SubscriptionRef.get(reading))) yield* SubscriptionRef.set(reading, next)
  })
  yield* Effect.forkScoped(Effect.forever(Effect.delay(publish, second)))

  // Views changed together are drawn again in one task, from the first view drawn to
  // the last element patched: a task queued as the first view draws runs once it is done.
  const drawing = yield* Ref.make(Option.none<bigint>())
  const settle = Effect.gen(function* () {
    const started = yield* Ref.getAndSet(drawing, Option.none())
    if (Option.isNone(started)) return
    const millis = Number((yield* Clock.currentTimeNanos) - started.value) / 1_000_000
    yield* Ref.update(meter, (current) => drew(current, millis))
  })
  const start = Effect.gen(function* () {
    if (Option.isSome(yield* Ref.get(drawing))) return
    yield* Ref.set(drawing, Option.some(yield* Clock.currentTimeNanos))
    // A browser task: the edge where the drawing's end enters the meter.
    queueMicrotask(() => Effect.runSync(settle))
  })
  return Overhead.of({ reading, redrawing: () => Effect.runSync(start) })
})

/**
 * What a panel costs the page it inspects, as a service: a reading a second, and a
 * hook that times each redraw of its views.
 *
 * @since 0.2.0
 * @category DevTools
 */
export class Overhead extends Context.Service<
  Overhead,
  {
    readonly reading: SubscriptionRef.SubscriptionRef<OverheadReading>
    /** Called as a view that follows the recording starts to draw: times the drawing it is part of. */
    readonly redrawing: () => void
  }
>()("adeptus-devtools/Overhead") {
  static readonly layer: Layer.Layer<Overhead, never, Timeline> = Layer.effect(Overhead, make)
}
