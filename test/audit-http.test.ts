// From the Effect audit of 454e357: what Cache-Control promises, kept.
import { Effect, Layer, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Freshness, Store } from "../src/router/advanced"

const run = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(program).pipe(
    Effect.provide(Layer.mergeAll(Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer())),
  ))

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

it("asks again on every read of a no-cache answer, in the same millisecond too", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const { loads, options } = reading("no-cache")
  yield* store.read("feed", options)
  const second = yield* store.read("feed", options)
  expect(loads()).toBe(2)
  expect(second.source).toBe("network")
})))

it("never draws a must-revalidate answer stale, with no max-age to go by", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const { loads, options } = reading("must-revalidate")
  yield* store.read("feed", options)
  yield* TestClock.adjust("500 millis")
  expect((yield* store.read("feed", options)).source).toBe("cache")
  yield* TestClock.adjust("1 second")
  const late = yield* store.read("feed", options)
  expect(late.source).toBe("network")
  expect(loads()).toBe(2)
})))
