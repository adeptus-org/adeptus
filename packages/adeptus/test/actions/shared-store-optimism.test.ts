// Two routers over one store: an action's optimistic change is shown on the screen of
// the router that sent it, and never written to the store they share.
import { Boolean as Bool, Data, Deferred, Effect, Fiber, Layer, Match, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import type { AnyRoute, RouterService } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

class Refused extends Data.TaggedError("Refused")<{}> {}

const dataOf = (router: RouterService<AnyRoute>) => {
  const { screen } = router.snapshot()
  return Match.value(screen).pipe(
    Match.tag("Ready", (ready) => ready.data),
    Match.orElse(() => undefined),
  )
}

describe("two routers sharing a store", () => {
  it("each shows its own change, and the first taken back leaves the second's shown", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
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
                  Bool.match(input.n === "1", {
                    onTrue: () => Effect.andThen(Deferred.await(gates.one), Effect.fail(new Refused())),
                    onFalse: () => Effect.andThen(Deferred.await(gates.ten), Effect.succeed(10)),
                  }),
              }),
            }),
          })
          const routes = Route.tree([{ path: "/", route: total }])
          const store = yield* Caches.make
          const open = Effect.gen(function* () {
            const memory = yield* Navigation.makeMemory("https://app.test/")
            return yield* Router.make({ routes }).pipe(
              Effect.provideService(Navigation.Navigation, memory.backend),
              Store.provide(store),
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
          expect(dataOf(first)).toBe(1)
          expect(dataOf(second)).toBe(10)
          expect(Option.getOrNull(store.peek("total"))?.data).toBe(0)
          yield* Deferred.succeed(gates.one, undefined)
          yield* Fiber.join(one)
          expect(dataOf(first)).toBe(0)
          expect(dataOf(second)).toBe(10)
          expect(Option.getOrNull(store.peek("total"))?.data).toBe(0)
          yield* Deferred.succeed(gates.ten, undefined)
          yield* Fiber.join(ten)
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            headless,
            Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)),
            TestClock.layer(),
          ),
        ),
      ),
    ))
})
