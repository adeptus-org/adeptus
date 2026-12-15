import { Effect, Exit, Layer } from "effect"
import { expect, it } from "vitest"
import * as Navigation from "../../src/navigation"

// The handlers the Navigation API is given, as the browser runs them: a Promise.
const handle = Navigation.handlerOf((effect, options) => Effect.runFork(effect, options))

it("lets the navigation go on when its Effect succeeds", async () => {
  await expect(handle(Effect.void)()).resolves.toBeUndefined()
})

it("tells the browser to cancel when its Effect fails with NavigationCancelled", async () => {
  const rejected = await handle(Effect.fail(new Navigation.NavigationCancelled()))().catch((error) => error)
  expect(rejected).toBeInstanceOf(DOMException)
  expect(rejected.name).toBe("AbortError")
})

it("interrupts its fiber when the event's signal aborts, and rejects", async () => {
  const controller = new AbortController()
  let interrupted = false
  let finished = false
  const waiting = handle(
    Effect.never.pipe(
      Effect.onInterrupt(() => Effect.sync(() => (interrupted = true))),
      Effect.ensuring(Effect.sync(() => (finished = true))),
    ),
    controller.signal,
  )()
  controller.abort()
  const rejected = await waiting.catch((error) => error)
  expect(rejected.name).toBe("AbortError")
  expect([interrupted, finished]).toEqual([true, true])
})

it("interrupts at once for a signal already aborted, without running to its end", async () => {
  const controller = new AbortController()
  controller.abort()
  let ran = false
  const exit = await handle(
    Effect.sleep("1 second").pipe(Effect.andThen(Effect.sync(() => (ran = true)))),
    controller.signal,
  )().then(
    () => Exit.void,
    () => Exit.fail("cancelled"),
  )
  expect(Exit.isFailure(exit)).toBe(true)
  expect(ran).toBe(false)
})

// A navigation replaced by another stops waiting; its load, shared through the store,
// goes on and is kept, so a return to it finds it.
import { Deferred, Fiber, PubSub } from "effect"
import { Route, Router } from "../../src"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it("stops the decision of a replaced navigation, and keeps its load going into the store", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let loads = 0
      let loadInterrupted = false
      const started = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
      const slow = Route.define({
        id: "slow",
        key: () => "slow",
        load: () =>
          Effect.sync(() => loads++).pipe(
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Deferred.await(finish)),
            Effect.as("slow"),
            Effect.onInterrupt(() => Effect.sync(() => (loadInterrupted = true))),
          ),
        staleTime: "1 minute",
      })
      const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/slow", route: slow },
          { path: "/other", route: other },
        ]),
      })
      yield* router.firstScreen
      const first = yield* Effect.forkChild(Effect.exit(router.navigate("/slow")))
      yield* Deferred.await(started)
      yield* router.navigate("/other")
      const replaced = yield* Fiber.join(first)
      expect(
        Exit.isFailure(replaced) && replaced.cause.reasons[0]?._tag === "Fail" && replaced.cause.reasons[0].error._tag,
      ).toBe("NavigationAborted")
      expect(loadInterrupted).toBe(false)
      const changes = yield* router.store.changes
      yield* Deferred.succeed(finish, undefined)
      yield* Effect.repeat(PubSub.take(changes), { until: (key) => key === "slow" })
      yield* router.navigate("/slow")
      expect(loads).toBe(1)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(layerMemory, headless)),
      Effect.provide(Navigation.layerMemory("https://app.test/")),
    ),
  ))

// What reaches the browser is what happened.
it("never starts an Effect whose signal was aborted before, not even a synchronous one", async () => {
  const controller = new AbortController()
  controller.abort()
  let ran = false
  const rejected = await handle(
    Effect.sync(() => void (ran = true)),
    controller.signal,
  )().catch((error) => error)
  expect(rejected.name).toBe("AbortError")
  expect(ran).toBe(false)
})

it("rejects with a defect itself, not as a cancellation", async () => {
  const bug = new Error("the renderer broke")
  const rejected = await handle(Effect.die(bug))().catch((error) => error)
  expect(rejected).toBe(bug)
})
