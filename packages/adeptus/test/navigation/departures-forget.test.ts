// A start is forgotten a second after it: the second after the latest start, not the
// one after an earlier start that a later one replaced.
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import * as Departures from "../../src/navigation/browser/Departures"

it.effect("keeps a later start past the second of an earlier one", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    departures.start()
    yield* TestClock.adjust("900 millis")
    departures.start()
    yield* TestClock.adjust("200 millis")
    expect(departures.taken(new Event("beforeunload"))).toBe(true)
  }),
)

it.effect("forgets the latest start a second after it", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    departures.start()
    yield* TestClock.adjust("900 millis")
    departures.start()
    yield* TestClock.adjust("1 second")
    expect(departures.taken(new Event("beforeunload"))).toBe(false)
  }),
)

it.effect("does not let a settled start's timer forget the next one", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    departures.start()
    departures.settle()
    yield* TestClock.adjust("500 millis")
    departures.start()
    yield* TestClock.adjust("600 millis")
    expect(departures.taken(new Event("beforeunload"))).toBe(true)
  }),
)

// The timeline the review reproduced: the first start was taken, the second is still on
// its way when the first one's second ends.
it.effect("keeps a start made after an earlier one was taken", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    departures.start()
    yield* TestClock.adjust("999 millis")
    expect(departures.taken(new Event("beforeunload"))).toBe(true)
    departures.start()
    yield* TestClock.adjust("2 millis")
    expect(departures.taken(new Event("beforeunload"))).toBe(true)
  }),
)

it.effect("does not take a start a later listener cancelled", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    let cancelled = false
    departures.start(() => cancelled)
    cancelled = true
    expect(departures.taken(new Event("beforeunload"))).toBe(false)
  }),
)

it.effect("answers every listener of one event alike, and the next event anew", () =>
  Effect.gen(function* () {
    const departures = yield* Departures.make
    departures.start()
    const event = new Event("beforeunload")
    expect(departures.taken(event)).toBe(true)
    expect(departures.taken(event)).toBe(true)
    expect(departures.taken(new Event("beforeunload"))).toBe(false)
  }),
)
