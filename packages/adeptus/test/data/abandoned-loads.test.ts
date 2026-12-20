// A load nobody waits for any more (its navigation superseded) goes on for a grace
// period, which a reader coming back joins; then it is ended and its signal aborted.
import { Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Route, Router, Session } from "../../src"
import { Renderer } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { memoryCache } from "../support/defaults"
import { ABANDONED_LOAD_GRACE } from "../../src/core/loads/Loads"

const make = () => {
  const seen = { started: 0, aborted: 0, finished: 0 }
  const home = Route.define({ id: "home", load: { success: Schema.String, run: () => Effect.succeed("home") } })
  const other = Route.define({ id: "other", load: { success: Schema.String, run: () => Effect.succeed("other") } })
  const slow = Route.define({
    id: "slow",
    load: {
      success: Schema.String,
      run: ({ signal }) =>
        Effect.suspend(() => {
          seen.started++
          // Aborted while it still runs: a signal is aborted too once its load is over.
          signal.addEventListener("abort", () => {
            if (seen.finished === 0) seen.aborted++
          })
          return Effect.as(
            Effect.andThen(
              Effect.sleep("20 seconds"),
              Effect.sync(() => seen.finished++),
            ),
            "slow",
          )
        }),
    },
  })
  const tree = Route.tree([
    { path: "/", route: home },
    { path: "/slow", route: slow },
    { path: "/other", route: other },
  ])
  class App extends Router.Service<App>()("test/abandoned-loads", tree) {}
  const services = App.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(Navigation.layerMemory("https://app.test/"), Session.anonymous, memoryCache, Renderer.headless),
    ),
  )
  return { seen, App, services }
}

it.effect("ends the load of a superseded navigation once its grace period is over", () => {
  const { seen, App, services } = make()
  return Effect.gen(function* () {
    const router = yield* App
    yield* Effect.yieldNow
    const slow = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("10 millis")
    expect(seen.started).toBe(1)
    yield* router.navigate("/other")
    yield* Fiber.await(slow)
    yield* TestClock.adjust("1 second")
    expect(seen.aborted).toBe(0)
    yield* TestClock.adjust(ABANDONED_LOAD_GRACE)
    expect(seen.aborted).toBe(1)
    yield* TestClock.adjust("30 seconds")
    expect(seen.finished).toBe(0)
  }).pipe(Effect.provide(services))
})

it.effect("a reader that comes back within the grace period joins the same load", () => {
  const { seen, App, services } = make()
  return Effect.gen(function* () {
    const router = yield* App
    yield* Effect.yieldNow
    const first = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("10 millis")
    yield* router.navigate("/other")
    yield* Fiber.await(first)
    yield* TestClock.adjust("1 second")
    const again = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("30 seconds")
    yield* Fiber.join(again)
    expect(seen).toEqual({ started: 1, aborted: 0, finished: 1 })
    expect((yield* router.state).screen.href).toBe("/slow")
  }).pipe(Effect.provide(services))
})

it.effect("a second departure gives the returning reader a full grace period", () => {
  const { seen, App, services } = make()
  return Effect.gen(function* () {
    const router = yield* App
    yield* Effect.yieldNow
    const first = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("10 millis")
    yield* router.navigate("/other")
    yield* Fiber.await(first)
    yield* TestClock.adjust("3 seconds")
    const again = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("1 second")
    yield* router.navigate("/other")
    yield* Fiber.await(again)
    expect(seen).toEqual({ started: 1, finished: 0, aborted: 0 })
    yield* TestClock.adjust("2 seconds")
    expect(seen.aborted).toBe(0)
    yield* TestClock.adjust("3 seconds")
    expect(seen.aborted).toBe(1)
  }).pipe(Effect.provide(services))
})
