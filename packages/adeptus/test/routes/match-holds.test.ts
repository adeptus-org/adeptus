// What the router keeps for a match (its owner, its level's services) lasts as long as
// something needs it: an immediate commit's page keeps its services through the wait
// for its data, after the attempt that drew its loading screen has ended, and through
// another navigation that ends meanwhile without drawing.
import { Context, Deferred, Effect, Fiber, Layer, Option } from "effect"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Renderer, Store } from "../../src/advanced"
import { layerMemory } from "../../src/navigation"

class Theme extends Context.Service<Theme, string>()("test/match-holds/Theme") {}

it("keeps an immediate page's services while its data arrives, through a navigation that draws nothing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const data = yield* Deferred.make<string>()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const page = Route.define({
        id: "page",
        commit: "immediate",
        provides: Layer.succeed(Theme, "dark"),
        load: () => Deferred.await(data),
      })
      // A guard that refuses: its navigation ends without drawing anything.
      const closed = Route.define({ id: "closed", guard: () => Effect.fail("closed"), load: () => Effect.void })
      const routes = Route.tree([
        { path: "/", route: home },
        { path: "/page", route: page },
        { path: "/closed", route: closed },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const toPage = yield* Effect.forkChild(router.navigate("/page"))
      while (router.snapshot().screen._tag !== "Loading") yield* Effect.yieldNow
      yield* Effect.exit(router.navigate("/closed"))
      yield* Deferred.succeed(data, "here")
      yield* Fiber.join(toPage)
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") throw new Error(`the page is drawn, not ${screen._tag}`)
      expect(screen.data).toBe("here")
      const services = router.servicesOf(screen)
      expect(Option.map(services, (context) => Context.getOption(context, Theme))).toEqual(
        Option.some(Option.some("dark")),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless),
      ),
    ),
  ))
