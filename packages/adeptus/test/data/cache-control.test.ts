// What Cache-Control promises, kept.
import { Effect, Layer, Option, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Freshness, Store } from "../../src/advanced"
import * as Caches from "../../src/cache"

const run = <A>(
  program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>,
) =>
  Effect.runPromise(
    Effect.scoped(program).pipe(
      Effect.provide(
        Layer.mergeAll(Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer()),
      ),
    ),
  )

const feed = Store.DataKey.make("feed")

const reading = (control: string) => {
  let loads = 0
  const options = {
    staleMillis: 1_000,
    force: false,
    schema: Schema.Number,
    load: Effect.sync(() => ++loads),
    freshness: () => Freshness.fromHeaders(new Headers({ "cache-control": control })),
  }
  return { options, loads: () => loads }
}

// A decision (NOTES.md, frescura por HTTP): a no-cache answer is stale at once, and
// drawn while its reader asks again behind it; waiting is the query's choice.
it("draws a no-cache answer stale at once, in the same millisecond too, for its reader to ask again", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const { loads, options } = reading("no-cache")
      yield* store.read(feed, options)
      const second = yield* store.read(feed, options)
      expect(loads()).toBe(1)
      expect(second.source).toBe("stale-cache")
      const forced = yield* store.read(feed, { ...options, force: true })
      expect(loads()).toBe(2)
      expect(forced.source).toBe("network")
    }),
  ))

it("asks again on every read of a no-cache answer whose reader waits for it", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const { loads, options } = reading("no-cache")
      const waiting = {
        ...options,
        freshness: () => Option.map(options.freshness(), (said) => ({ ...said, staleFor: 0 })),
      }
      yield* store.read(feed, waiting)
      const second = yield* store.read(feed, waiting)
      expect(loads()).toBe(2)
      expect(second.source).toBe("network")
    }),
  ))

it("never draws a must-revalidate answer stale, with no max-age to go by", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const { loads, options } = reading("must-revalidate")
      yield* store.read(feed, options)
      yield* TestClock.adjust("500 millis")
      expect((yield* store.read(feed, options)).source).toBe("cache")
      yield* TestClock.adjust("1 second")
      const late = yield* store.read(feed, options)
      expect(late.source).toBe("network")
      expect(loads()).toBe(2)
    }),
  ))
