// `router.forScreen` runs for as long as its screen: a change that keeps the screen
// (a query changed in place) leaves it running; another screen ends it.
import { Deferred, Effect, Fiber, Layer, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

describe("work run for a screen", () => {
  it("outlives a replace that keeps the screen, and ends with another screen", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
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
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/list", route: list },
              { path: "/other", route: other },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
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
        }),
      ).pipe(
        Effect.provide(
          storeLayer.pipe(
            Layer.provideMerge(KeyValueStore.layerMemory),
            Layer.merge(headless),
            Layer.provideMerge(TestClock.layer()),
          ),
        ),
      ),
    ))

  it("started for the new screen as soon as it is heard: the old screen's end leaves it running", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const one = Route.define({ id: "one", load: () => Effect.succeed("one") })
          const two = Route.define({ id: "two", load: () => Effect.succeed("two") })
          const memory = yield* Navigation.makeMemory("https://app.test/one")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/one", route: one },
              { path: "/two", route: two },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* Effect.sleep("10 millis")
          // The old screen's work takes its time to end: its finalizer is still pending.
          const ending = yield* Deferred.make<void>()
          yield* router.forScreen(Effect.onInterrupt(Effect.never, () => Deferred.await(ending)))
          const started = yield* Deferred.make<Fiber.Fiber<never>>()
          const first = router.snapshot().screen.screenId
          yield* Effect.forkScoped(
            Stream.runForEach(router.changes, (state) =>
              Effect.when(
                Effect.flatMap(router.forScreen(Effect.never), (work) => Deferred.succeed(started, work)),
                Effect.succeed(state.screen._tag === "Ready" && state.screen.screenId !== first),
              ),
            ),
          )
          yield* router.navigate("/two")
          const work = yield* Deferred.await(started)
          yield* Effect.sleep("10 millis")
          yield* Deferred.succeed(ending, undefined)
          yield* Effect.sleep("10 millis")
          expect(work.pollUnsafe()).toBeUndefined()
        }),
      ).pipe(
        Effect.provide(
          storeLayer.pipe(
            Layer.provideMerge(KeyValueStore.layerMemory),
            Layer.merge(headless),
            Layer.provideMerge(TestClock.layer()),
          ),
        ),
      ),
    ))

  it("ends all of the old screen's work at once: a slow finalizer holds back none of the rest", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const one = Route.define({ id: "one", load: () => Effect.succeed("one") })
          const two = Route.define({ id: "two", load: () => Effect.succeed("two") })
          const memory = yield* Navigation.makeMemory("https://app.test/one")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/one", route: one },
              { path: "/two", route: two },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* Effect.sleep("10 millis")
          // Two pieces of the old screen's work: one ends at once, the other takes its time.
          const quick = yield* Deferred.make<void>()
          const ending = yield* Deferred.make<void>()
          yield* router.forScreen(Effect.onInterrupt(Effect.never, () => Deferred.succeed(quick, undefined)))
          yield* router.forScreen(Effect.onInterrupt(Effect.never, () => Deferred.await(ending)))
          yield* router.navigate("/two")
          yield* Effect.sleep("10 millis")
          // The new screen is drawn while the slow one still ends: the quick one has ended.
          const seen = { screen: router.snapshot().screen, quickEnded: yield* Deferred.isDone(quick) }
          yield* Deferred.succeed(ending, undefined)
          expect(seen).toMatchObject({ screen: { _tag: "Ready", routeId: "two" }, quickEnded: true })
        }),
      ).pipe(
        Effect.provide(
          storeLayer.pipe(
            Layer.provideMerge(KeyValueStore.layerMemory),
            Layer.merge(headless),
            Layer.provideMerge(TestClock.layer()),
          ),
        ),
      ),
    ))
})
