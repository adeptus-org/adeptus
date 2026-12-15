// @vitest-environment happy-dom
import { Duration, Effect, Stream, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import type { Journal } from "@adeptus/core"
import { describe, expect, it, vi } from "vitest"
import { Overhead } from "../src/Overhead"
import * as Panel from "../src/Panel"
import { Timeline } from "../src/Timeline"
import * as Controls from "../src/Controls"
import { count, drew, initialMeter, read } from "../src/Overhead"

const event = (seq: number): Journal.RouterEvent => ({
  _tag: "KeysExpired",
  seq,
  at: seq,
  cause: "explicit",
  keys: [`key-${seq}`],
})

const services = (size: number) =>
  Panel.services({ document, controls: Controls.inert, mode: "popout", size, initialOpen: true, redaction: [] })

describe("the recording's changes", () => {
  it("publishes each batch as a delta of what it kept and dropped, leaving earlier logs as they were", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const timeline = yield* Timeline
          const changes = yield* timeline.changes
          yield* timeline.ingestEvents([event(1), event(2)])
          const first = yield* SubscriptionRef.get(timeline.rawEvents)
          yield* timeline.ingestEvents([event(3), event(4)])
          yield* timeline.replaceEvents([event(5)])
          const deltas = Array.from(yield* Stream.runCollect(Stream.take(changes, 3)))
          expect(deltas.map(({ _tag, kept }) => ({ _tag, kept }))).toEqual([
            { _tag: "Appended", kept: 2 },
            { _tag: "Appended", kept: 3 },
            { _tag: "Replaced", kept: 1 },
          ])
          expect(deltas[1]).toMatchObject({ events: [event(3), event(4)], droppedEvents: [event(1)] })
          expect(deltas[1]._tag === "Appended" && deltas[1].droppedEntries.map((e) => e.journalSeq)).toEqual([1])
          expect(deltas[1]._tag === "Appended" && deltas[1].entries.map((e) => e.journalSeq)).toEqual([3, 4])
          expect(first.items.map((e) => e.seq)).toEqual([1, 2])
        }).pipe(Effect.provide(services(3))),
      ),
    ))
})

describe("the panel's own overhead", () => {
  it("counts events a second, the events it keeps and their weight, and the time per batch", () => {
    const took = Duration.millis(2)
    const meter = [
      {
        _tag: "Appended",
        events: [event(1), event(2)],
        entries: [],
        droppedEvents: [],
        droppedEntries: [],
        kept: 2,
        took,
      },
      {
        _tag: "Appended",
        events: [event(3)],
        entries: [],
        droppedEvents: [],
        droppedEntries: [],
        kept: 3,
        took: Duration.millis(4),
      },
    ] as const
    const counted = drew(drew(meter.reduce(count, initialMeter), 5), 7)
    const [reading, next] = read(counted, 500)
    expect(reading).toMatchObject({ eventsPerSecond: 6, kept: 3, batchMillis: 3, drawMillis: 6 })
    expect(reading.keptBytes).toBeGreaterThan(3 * 40)
    // A quiet second keeps what is kept and the last batch's and drawing's times.
    expect(read(next, 1000)[0]).toMatchObject({ eventsPerSecond: 0, kept: 3, batchMillis: 4, drawMillis: 7 })
  })

  it("reads the meter once a second as batches arrive", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const timeline = yield* Timeline
          const { reading } = yield* Overhead
          yield* timeline.ingestEvents([event(1), event(2), event(3)])
          yield* timeline.ingestEvents([event(4)])
          yield* Effect.yieldNow
          expect((yield* SubscriptionRef.get(reading)).kept).toBe(0)
          yield* TestClock.adjust(Duration.seconds(1))
          expect(yield* SubscriptionRef.get(reading)).toMatchObject({ eventsPerSecond: 4, kept: 4 })
          yield* TestClock.adjust(Duration.seconds(1))
          expect(yield* SubscriptionRef.get(reading)).toMatchObject({ eventsPerSecond: 0, kept: 4 })
        }).pipe(Effect.provide(services(10)), Effect.provide(TestClock.layer())),
      ),
    ))

  it.each(["docked", "popout"] as const)("shows the reading beside the recording in %s mode", (mode) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(document, { ...Controls.inert, command: vi.fn() }, { open: true, mode })
          const shadow = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
          panel.event(event(1))
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(shadow.querySelector(".rec-pill")?.textContent).toContain("1")),
          )
          const readout = shadow.querySelector<HTMLElement>(".dt-overhead")
          expect(readout?.textContent).toMatch(/ev\/s · \d+ KB · [\d.]+ ms rec · [\d.]+ ms draw/)
          expect(readout?.title).toContain("What DevTools itself costs this page")
        }),
      ),
    ),
  )
})
