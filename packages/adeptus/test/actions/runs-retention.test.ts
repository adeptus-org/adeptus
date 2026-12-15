// What sent a run (a button, an element) is not held by the router once its screen
// is left: only the button's own run names it, and that goes with the screen.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

setFlagsFromString("--expose-gc")
const gc: () => void = runInNewContext("gc")

describe("the source of a run that is done", () => {
  it("is let go once its screen is left", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const counter = Route.define({
            id: "counter",
            load: () => Effect.succeed(0),
            actions: ({ action }) => ({ save: action({ run: () => Effect.succeed("saved") }) }),
          })
          const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/", route: counter },
              { path: "/other", route: other },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          const data = new FormData()
          data.set("intent", "save")
          const sent = yield* Effect.suspend(() => {
            const button = { name: "a button" }
            return Effect.as(router.submit("/", data, button), { ref: new WeakRef(button) })
          })
          yield* router.navigate("/other")
          expect(router.snapshot().runs).toEqual([])
          for (let round = 0; round < 5 && sent.ref.deref() !== undefined; round++) {
            yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))
            gc()
          }
          expect(sent.ref.deref()).toBeUndefined()
        }),
      ).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless))),
    ))
})

describe("a button's run before a screen was committed", () => {
  it("never speaks again for it once the run after it is interrupted", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>()
          const counter = Route.define({
            id: "counter",
            load: () => Effect.succeed(0),
            actions: ({ action }) => ({
              save: action({ run: () => Effect.succeed("saved") }),
              slow: action({ run: () => Effect.as(Deferred.await(gate), "slow") }),
            }),
          })
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
          const router = yield* Router.make({
            routes: Route.tree([
              { path: "/", route: counter },
              { path: "/other", route: other },
            ]),
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* router.firstScreen
          const button = {}
          const form = (intent: string) => {
            const data = new FormData()
            data.set("intent", intent)
            return data
          }
          yield* router.submit("/", form("save"), button)
          const running = yield* Effect.forkChild(router.submit("/", form("slow"), button))
          yield* Effect.promise(() =>
            expect.poll(() => router.snapshot().runs.map((run) => run.status)).toEqual(["pending"]),
          )
          // Another screen is committed: the button's done run goes with the screen before.
          yield* router.navigate("/other")
          expect(router.snapshot().runs.map((run) => run.intent)).toEqual(["slow"])
          yield* Fiber.interrupt(running)
          expect(router.snapshot().runs).toEqual([])
        }),
      ).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless))),
    ))
})
