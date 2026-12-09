// `router.forScreen` runs for as long as its screen: a change that keeps the screen
// (a query changed in place) leaves it running; another screen ends it.
import { Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

describe("work run for a screen", () => {
  it("outlives a replace that keeps the screen, and ends with another screen", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const list = Route.define({
        id: "list",
        search: Schema.Struct({ q: Schema.optional(Schema.String) }),
        // The same key whatever the query: the screen is updated in place.
        key: () => "list",
        load: () => Effect.succeed("list"),
      })
      const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
      const memory = yield* Navigation.makeMemory("https://app.test/list")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/list", route: list }, { path: "/other", route: other }]) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* Effect.sleep("10 millis")
      const before = router.snapshot().screen.screenId
      const work = yield* router.forScreen(Effect.never)
      yield* router.navigate("/list?q=a", { history: "replace" })
      yield* Effect.sleep("10 millis")
      expect(router.snapshot().screen.screenId).toBe(before)
      expect(work.pollUnsafe()).toBeUndefined()
      yield* router.navigate("/other")
      yield* Effect.sleep("10 millis")
      expect((yield* Fiber.await(work))._tag).toBe("Failure")
    })).pipe(
      Effect.provide(Store.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(Session.anonymous), Layer.provideMerge(TestClock.layer()))),
    ) as Effect.Effect<void, unknown, never>))
})
