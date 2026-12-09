// Two routers over one store: each action's optimistic change is its own, whatever
// run number each router gives it.
import { Data, Deferred, Effect, Fiber, Layer, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

class Refused extends Data.TaggedError("Refused")<{}> {}

describe("two routers sharing a store", () => {
  it("the first's change taken back leaves the second's, still pending, shown", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const gates = { one: yield* Deferred.make<void>(), ten: yield* Deferred.make<void>() }
      const total = Route.define({
        id: "total",
        key: () => "total",
        load: () => Effect.succeed(0),
        actions: ({ action }) => ({
          add: action({
            optimistic: ({ data, input }) => Number(data) + Number(input.n),
            run: ({ input }) =>
              input.n === "1"
                ? Effect.andThen(Deferred.await(gates.one), Effect.fail(new Refused()))
                : Effect.andThen(Deferred.await(gates.ten), Effect.succeed(10)),
          }),
        }),
      })
      const routes = Route.tree([{ path: "/", route: total }])
      const store = yield* Store.make
      const open = Effect.gen(function*() {
        const memory = yield* Navigation.makeMemory("https://app.test/")
        return yield* Router.make({ routes }).pipe(
          Effect.provideService(Navigation.Navigation, memory.backend),
          Effect.provideService(Store.Store, store),
        )
      })
      const first = yield* open
      const second = yield* open
      yield* Effect.sleep("10 millis")
      const add = (n: string) => {
        const data = new FormData()
        data.set("intent", "add")
        data.set("n", n)
        return data
      }
      const one = yield* Effect.forkChild(Effect.exit(first.submit("/", add("1"))))
      const ten = yield* Effect.forkChild(second.submit("/", add("10")))
      yield* Effect.sleep("5 millis")
      expect(Option.getOrNull(store.peek("total"))?.data).toBe(11)
      yield* Deferred.succeed(gates.one, undefined)
      yield* Fiber.join(one)
      expect(Option.getOrNull(store.peek("total"))?.data).toBe(10)
      yield* Deferred.succeed(gates.ten, undefined)
      yield* Fiber.join(ten)
    })).pipe(
      Effect.provide(Layer.mergeAll(Session.anonymous, Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer())),
    ) as Effect.Effect<void, unknown, never>))
})

describe("a change's id over a store that moved to another session", () => {
  it("is never given again: one taken back by the old id leaves the new one shown", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const store = yield* Store.make
      yield* store.adopt("total", 1, { lifetime: { freshFor: 60_000, usableFor: null } })
      const before = Option.getOrThrow(yield* store.patch("total", (data) => Number(data) + 1))
      yield* store.rotate("someone else")
      yield* store.adopt("total", 10, { lifetime: { freshFor: 60_000, usableFor: null } })
      const after = Option.getOrThrow(yield* store.patch("total", (data) => Number(data) + 100))
      expect(after).not.toBe(before)
      yield* store.unpatch("total", before)
      expect(Option.getOrNull(store.peek("total"))?.data).toBe(110)
    })).pipe(Effect.provide(Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory))))))
})
