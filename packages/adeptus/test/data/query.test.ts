// The router's own queries, used directly: their contracts outside any screen.
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query } from "../../src"
import { Store } from "../../src/advanced"
import { storeLayer } from "../support/defaults"

const run = <A>(body: Effect.Effect<A, unknown, Store.Store | Store.Ports>) =>
  Effect.runPromise(
    body.pipe(
      Effect.provide(
        storeLayer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.provideMerge(TestClock.layer())),
      ),
    ),
  )

describe("Query", () => {
  it("arguments the schema cannot encode fail, typed, before the store is read, written or made old", () => {
    let fetches = 0
    // A fraction: the type says number, the schema's check says between 0 and 1.
    class Ratio extends Query.Service<Ratio>()("test/query/Ratio", {
      args: { n: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })) },
      success: Schema.Number,
      staleTime: "1 minute",
    }) {
      static readonly layer = this.toLayer(({ n }) => Effect.sync(() => (fetches++, n)))
    }
    return run(
      Effect.gen(function* () {
        const one = yield* Effect.flip(Ratio.get({ n: 2 }))
        const two = yield* Effect.flip(Ratio.get({ n: 3 }))
        expect([one._tag, two._tag]).toEqual(["InvalidQueryArgs", "InvalidQueryArgs"])
        expect(fetches).toBe(0)
        // A valid entry is not made old by an invalid one.
        expect(yield* Ratio.get({ n: 0.5 })).toBe(0.5)
        expect((yield* Effect.flip(Ratio.invalidate({ n: 9 })))._tag).toBe("InvalidQueryArgs")
        expect(yield* Ratio.get({ n: 0.5 })).toBe(0.5)
        expect(fetches).toBe(1)
      }).pipe(Effect.provide(Ratio.layer)),
    )
  })

  it("invalidates the undefined argument without expiring another fresh entry", () => {
    let reads = 0
    const item = Query.define("test/query/OptionalInput", {
      args: Schema.UndefinedOr(Schema.String),
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.sync(() => ++reads),
    })
    return run(
      Effect.gen(function* () {
        expect(yield* item.get(undefined)).toBe(1)
        expect(yield* item.get("other")).toBe(2)
        yield* item.invalidate(undefined)
        expect(yield* item.get("other")).toBe(2)
        expect(yield* item.get(undefined)).toBe(3)
        yield* item.invalidateAll
        expect(yield* item.get("other")).toBe(4)
        expect(yield* item.get(undefined)).toBe(5)
      }),
    )
  })

  it("get answers what is fresh, or waits for the load: never a stale value", () => {
    let fetches = 0
    class Clock extends Query.Service<Clock>()("test/query/Clock", { success: Schema.Number, staleTime: 0 }) {
      static readonly layer = this.toLayer(() => Effect.sync(() => ++fetches))
    }
    return run(
      Effect.gen(function* () {
        expect(yield* Clock.get({})).toBe(1)
        yield* TestClock.adjust("1 minute")
        expect(yield* Clock.get({})).toBe(2)
        expect(fetches).toBe(2)
      }).pipe(Effect.provide(Clock.layer)),
    )
  })
})
