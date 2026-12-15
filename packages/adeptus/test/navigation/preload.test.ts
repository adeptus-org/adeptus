// `router.preload(href)` warms a destination through the store, without a screen or
// the history moving: a navigation there then draws what it read.
import { Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../../src"
import { Renderer } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { memoryCache } from "../support/defaults"

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}

const make = () => {
  const loaded: Array<string> = []
  const home = Route.define({ id: "home", dataSchema: Schema.String, load: () => Effect.succeed("home") })
  const slow = Route.define({
    id: "slow",
    dataSchema: Schema.String,
    staleTime: "1 minute",
    load: () =>
      Effect.as(
        Effect.andThen(
          Effect.sleep("1 second"),
          Effect.sync(() => loaded.push("slow")),
        ),
        "slow",
      ),
  })
  const closed = Route.define({
    id: "closed",
    dataSchema: Schema.String,
    guard: () => Effect.fail(new Refused()),
    load: () =>
      Effect.as(
        Effect.sync(() => loaded.push("closed")),
        "closed",
      ),
  })
  const tree = Route.tree([
    { path: "/", route: home },
    { path: "/slow", route: slow },
    { path: "/closed", route: closed },
  ])
  class App extends Router.Service<App>()("test/preload", tree) {}
  const memory = Effect.runSync(Effect.scoped(Navigation.makeMemory("https://app.test/")))
  const services = App.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Navigation.Navigation, memory.backend),
        Session.anonymous,
        memoryCache,
        Renderer.headless,
      ),
    ),
  )
  return { loaded, App, services, memory }
}

it("reads the destination into the store, and a navigation there draws it at once", () => {
  const { loaded, App, services, memory } = make()
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* App
      yield* Effect.yieldNow
      const before = (yield* router.state).screen
      const warming = yield* Effect.forkChild(router.preload("/slow"))
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(warming)
      expect(loaded).toEqual(["slow"])
      // Nothing drawn, nothing moved.
      expect((yield* router.state).screen).toBe(before)
      expect((yield* router.state).pending).toBeNull()
      expect(memory.entries()).toEqual(["/"])
      yield* router.navigate("/slow")
      const screen = (yield* router.state).screen
      expect(screen._tag).toBe("Ready")
      expect(screen.href).toBe("/slow")
      expect(loaded).toEqual(["slow"])
    }).pipe(Effect.provide(services), Effect.scoped, Effect.provide(TestClock.layer())),
  )
})

it("a navigation started while the preload is in flight joins its load", () => {
  const { loaded, App, services } = make()
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* App
      yield* Effect.yieldNow
      const warming = yield* Effect.forkChild(router.preload("/slow"))
      yield* TestClock.adjust("500 millis")
      yield* Fiber.interrupt(warming)
      const going = yield* Effect.forkChild(router.navigate("/slow"))
      yield* TestClock.adjust("500 millis")
      yield* Fiber.join(going)
      expect(loaded).toEqual(["slow"])
      expect((yield* router.state).screen.href).toBe("/slow")
    }).pipe(Effect.provide(services), Effect.scoped, Effect.provide(TestClock.layer())),
  )
})

it("leaves alone an address whose guard refuses, and one that is not the router's", () => {
  const { loaded, App, services } = make()
  return Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* App
      yield* Effect.yieldNow
      yield* router.preload("/closed")
      yield* router.preload("/nowhere")
      yield* router.preload("https://elsewhere.test/slow")
      expect(loaded).toEqual([])
    }).pipe(Effect.provide(services), Effect.scoped, Effect.provide(TestClock.layer())),
  )
})
