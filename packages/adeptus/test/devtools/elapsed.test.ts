import { Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { DataKey } from "../../src/core/Ids"
import * as Journal from "../../src/core/journal/Journal"
import * as Writer from "../../src/core/journal/Writer"
import { header, timingFrom } from "../../src/core/journal/ActionTiming"
import { stage, timed } from "../../src/server/ActionTiming"
import * as Reservation from "../../src/core/router/firstscreen/LateReservation"

// Simulate a correction of the system clock partway through a request.
const correction = Effect.andThen(TestClock.adjust(8), TestClock.setTime(1))

it.effect("loader failures keep their elapsed time and report the corrected timestamp", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(100)
    const journal = yield* Journal.make()
    const writer = yield* Writer.JournalWriter.pipe(
      Effect.provide(Writer.layer),
      Effect.provideService(Journal.RouterJournal, journal),
    )
    const load = writer.loader({ route: "home", key: DataKey.make("sample") }, Option.none())
    expect(yield* Effect.flip(load(() => Effect.andThen(correction, Effect.fail("offline"))))).toBe("offline")
    expect(yield* journal.events).toMatchObject([
      { _tag: "LoaderStarted", at: 100 },
      { _tag: "LoaderEnded", at: 1, outcome: "failure", millis: 8 },
    ])
  }),
)

it.effect("a wall clock correction cannot invalidate a server action timing header", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(100)
    const response = yield* timed(
      Effect.andThen(TestClock.adjust(2), stage("handler", Effect.as(correction, new Response()))),
    )
    expect(timingFrom(response.headers.get(header))).toEqual({
      totalMs: 10,
      phases: [{ phase: "handler", startMs: 2, durationMs: 8 }],
    })
  }),
)

it.effect("a late reservation measures the real wait across a wall clock correction", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(100)
    const settled: Array<Reservation.LateSettledInfo> = []
    const reservation = yield* Reservation.make({
      owner: yield* Effect.scope,
      key: DataKey.make("sample"),
      query: "sample",
      store: {
        reserve: () =>
          Effect.succeed({
            version: "",
            check: Effect.succeed(true),
            adopt: () => Effect.die("unused"),
            revoke: () => Effect.die("unused"),
          }),
        expire: () => Effect.succeed([]),
      },
      mine: Effect.succeed(true),
      current: () => true,
      release: () => {},
      take: () => Effect.die("no frame expected"),
      onSettled: (info) =>
        Effect.sync(() => {
          settled.push(info)
        }),
    })
    yield* correction
    yield* reservation.close
    expect(settled).toMatchObject([{ outcome: "released", millis: 8 }])
  }),
)
