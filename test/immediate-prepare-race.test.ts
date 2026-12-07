// An `immediate` commit whose views are ready before its data, and whose data fails:
// which screens does the router publish, in order? Measured on the test's clock.
import { Clock, Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { KeyValueStore } from "effect/persistence"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import * as Renderer from "../src/router/core/Renderer"

class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}

const run = (prepareMillis: number) =>
  Effect.gen(function*() {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
    const feed = Route.define("/feed", {
      id: "feed",
      load: () => Effect.andThen(Effect.sleep("20 millis"), Effect.fail(new Boom())),
      commit: "immediate",
    })
    const prepared: Array<string> = []
    const renderer: Renderer.RendererShape = {
      show: (_, apply) => apply,
      prepare: (target) =>
        Effect.andThen(Effect.sleep(`${prepareMillis} millis`), Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sync(() => prepared.push(`${target.state}:${target.routeIds.join("/")}@${now}`)))),
    }
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: [home, feed] }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provide(Renderer.layer(renderer)),
    )
    yield* Effect.sleep("5 millis")
    const screens: Array<string> = []
    const t0 = yield* Clock.currentTimeMillis
    const clock = yield* Clock.Clock
    router.subscribe((state) => {
      const tag = `${state.screen._tag}:${state.screen.routeId}`
      if (!screens.some((s) => s.startsWith(tag))) screens.push(`${tag}@${clock.currentTimeMillisUnsafe() - t0}`)
    })
    yield* router.navigate("/feed")
    yield* Effect.sleep("200 millis")
    return { screens, prepared }
  }).pipe(
    Effect.scoped,
    Effect.provide(Store.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.provideMerge(TestClock.layer()))),
    Effect.runPromise,
  )

describe("immediate commit: views ready before data that fails", () => {
  it("prepare first (5ms), load fails at 20ms", async () => {
    const { screens, prepared } = await run(5)
    // Never Ready. The loading views are asked for first, then the ready ones beside
    // the data, then the error ones once the data failed.
    expect(screens).toEqual(["Loading:feed@0", "Failed:feed@25"])
    expect(prepared.map((p) => p.split("@")[0])).toEqual(["ready:home", "loading:feed", "ready:feed", "error:feed"])
  })
  it("load fails first (20ms), each prepare takes 40ms", async () => {
    const { screens } = await run(40)
    // The data fails at 20ms: the failure waits for its error views (40ms), not for
    // the ready views it will not draw. Drawn at 60ms, not 80.
    expect(screens).toEqual(["Loading:feed@0", "Failed:feed@60"])
  })
})
