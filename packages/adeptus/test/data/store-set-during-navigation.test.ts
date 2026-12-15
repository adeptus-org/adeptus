// A change to a route's data made while its navigation waits for the rest of the
// screen (a slower layout): the screen that commits draws the store's value, not the
// one its load answered before the change.
import { Schema, Deferred, Effect, Fiber, Layer } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it("a store.set between the page's load and the commit is what the committed screen draws", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const layoutGate = yield* Deferred.make<void>()
      const pageLoaded = yield* Deferred.make<void>()
      const page = Route.define({
        id: "page",
        dataSchema: Schema.String,
        key: () => "page-data",
        load: () => Effect.andThen(Deferred.succeed(pageLoaded, undefined), Effect.succeed("from load")),
      })
      const layout = Route.define({ id: "layout", load: () => Effect.as(Deferred.await(layoutGate), "layout") })
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/p", layout: layout, index: page },
        ]),
      }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
      const going = yield* Effect.forkChild(router.navigate("/p"))
      yield* Deferred.await(pageLoaded)
      yield* Effect.yieldNow
      // The page's data is in the store; the layout still holds the commit.
      yield* router.store.set(Store.key("page-data", Schema.String), "changed meanwhile")
      yield* Deferred.succeed(layoutGate, undefined)
      yield* Fiber.join(going)
      const screen = router.snapshot().screen
      expect(screen._tag === "Ready" && screen.data).toBe("changed meanwhile")
    }).pipe(Effect.provide(Layer.merge(layerMemory, headless)), Effect.scoped),
  ))
