// A start is forgotten a second after it: the second after the latest start, not the
// one after an earlier start that a later one replaced.
import { Effect } from "effect"
import type { Scope } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import * as Departures from "../../src/navigation/browser/Departures"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())))

it("keeps a later start past the second of an earlier one", () =>
  run(
    Effect.gen(function* () {
      const departures = yield* Departures.make
      departures.start()
      yield* TestClock.adjust("900 millis")
      departures.start()
      yield* TestClock.adjust("200 millis")
      expect(departures.taken()).toBe(true)
    }),
  ))

it("forgets the latest start a second after it", () =>
  run(
    Effect.gen(function* () {
      const departures = yield* Departures.make
      departures.start()
      yield* TestClock.adjust("900 millis")
      departures.start()
      yield* TestClock.adjust("1 second")
      expect(departures.taken()).toBe(false)
    }),
  ))

it("does not let a settled start's timer forget the next one", () =>
  run(
    Effect.gen(function* () {
      const departures = yield* Departures.make
      departures.start()
      departures.settle()
      yield* TestClock.adjust("500 millis")
      departures.start()
      yield* TestClock.adjust("600 millis")
      expect(departures.taken()).toBe(true)
    }),
  ))
