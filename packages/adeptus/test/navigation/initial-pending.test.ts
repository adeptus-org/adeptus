// The document's first navigation, held by a guard while another page takes the screen:
// when it goes on, it does not mark that page as pending on its own address.
import { Deferred, Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

describe("a first navigation a guard holds", () => {
  it("after another page is drawn, never publishes its pending or origin over it", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const gate = yield* Deferred.make<void>()
          const slow = yield* Deferred.make<void>()
          const held = Route.define({
            id: "held",
            guard: () => Effect.asVoid(Deferred.await(gate)),
            load: () => Effect.as(Deferred.await(slow), "held"),
          })
          const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
          const memory = yield* Navigation.makeMemory("https://app.test/held")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/held", route: held },
              { path: "/other", route: other },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* router.navigate("/other")
          expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "other" })
          yield* Deferred.succeed(gate, undefined)
          yield* Effect.sleep("10 millis")
          expect(router.snapshot()).toMatchObject({ screen: { data: "other" }, pending: null, origin: null })
          yield* Deferred.succeed(slow, undefined)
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

  it("going on while a newer one is still pending, never takes its pending or origin", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const gate = yield* Deferred.make<void>()
          const slowOther = yield* Deferred.make<void>()
          const held = Route.define({
            id: "held",
            guard: () => Effect.asVoid(Deferred.await(gate)),
            load: () => Effect.never,
          })
          const other = Route.define({ id: "other", load: () => Effect.as(Deferred.await(slowOther), "other") })
          const memory = yield* Navigation.makeMemory("https://app.test/held")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/held", route: held },
              { path: "/other", route: other },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          const going = yield* Effect.forkChild(router.navigate("/other"))
          yield* Effect.sleep("10 millis")
          expect(router.snapshot()).toMatchObject({ pending: { href: "/other" }, origin: { href: "/other" } })
          // The older one's guard lets it through before the newer one commits.
          yield* Deferred.succeed(gate, undefined)
          yield* Effect.sleep("10 millis")
          expect(router.snapshot()).toMatchObject({ pending: { href: "/other" }, origin: { href: "/other" } })
          yield* Deferred.succeed(slowOther, undefined)
          yield* Fiber.join(going)
          expect(router.snapshot()).toMatchObject({ screen: { data: "other" }, pending: null, origin: null })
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
