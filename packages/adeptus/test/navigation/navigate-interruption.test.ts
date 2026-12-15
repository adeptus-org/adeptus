// `router.navigate` interrupted while its navigation is still being decided gives it
// up: the URL and the screen stay where they were, as Stop leaves them. Once
// committed, the navigation goes on and only the waiting stops.
import { Effect, Exit, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Renderer, Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"

const home = Route.define({ id: "home", dataSchema: Schema.String, load: () => Effect.succeed("home") })
const slow = Route.define({
  id: "slow",
  dataSchema: Schema.String,
  load: () => Effect.as(Effect.sleep("2 seconds"), "slow"),
})
const later = Route.define({
  id: "later",
  dataSchema: Schema.String,
  load: () => Effect.as(Effect.sleep("2 seconds"), "later"),
  commit: "immediate",
})
const tree = Route.tree([
  { path: "/", route: home },
  { path: "/slow", route: slow },
  { path: "/later", route: later },
])
class App extends Router.Service<App>()("test/navigate-interruption", tree) {}

const run = <A, E>(effect: Effect.Effect<A, E, App | Navigation.Navigation>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const services = App.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(Navigation.Navigation, memory.backend),
            Session.anonymous,
            Store.none,
            Renderer.headless,
          ),
        ),
      )
      return yield* Effect.provide(effect, services)
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  )

it("a timed out navigate does not commit afterwards", () =>
  run(
    Effect.gen(function* () {
      const router = yield* App
      const history = yield* Navigation.Navigation
      yield* Effect.yieldNow
      const first = (yield* router.state).screen
      const waited = yield* Effect.forkChild(Effect.timeout(router.navigate("/slow"), "100 millis"))
      yield* TestClock.adjust("100 millis")
      expect(Exit.isFailure(yield* Fiber.await(waited))).toBe(true)
      yield* TestClock.adjust("5 seconds")
      const screen = (yield* router.state).screen
      expect(screen.screenId).toBe(first.screenId)
      expect(screen.href).toBe("/")
      expect((yield* history.currentUrl).pathname).toBe("/")
      expect((yield* router.state).pending).toBeNull()
    }),
  ))

it("an immediate navigation committed before the interruption goes on", () =>
  run(
    Effect.gen(function* () {
      const router = yield* App
      yield* Effect.yieldNow
      const waited = yield* Effect.forkChild(router.navigate("/later"))
      yield* TestClock.adjust("10 millis")
      expect((yield* router.state).screen._tag).toBe("Loading")
      yield* Fiber.interrupt(waited)
      yield* TestClock.adjust("5 seconds")
      const screen = (yield* router.state).screen
      expect(screen._tag).toBe("Ready")
      expect(screen.href).toBe("/later")
    }),
  ))
