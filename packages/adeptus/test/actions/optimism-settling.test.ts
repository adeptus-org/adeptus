// An optimistic change is over once a load reaches its key, and a screen drawn while it
// is pending draws it from its first Ready.
import { Deferred, Effect, Fiber, HashMap, Layer, Ref, Schema } from "effect"
import type { Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Optimism from "../../src/core/router/actions/PendingChanges"
import { testCache } from "../support/defaults"
import { eventually } from "../support/eventually"
import { headless } from "../support/headless"

const storeLayer = Store.layer.pipe(Layer.provideMerge(testCache))
const platform = Layer.mergeAll(storeLayer, headless, Navigation.layerMemory("https://app.test/"))
const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Layer.Success<typeof platform>>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(platform)))
// Once what was awaited happened: lets anything still behind the screen run, so that
// a draw or a load too many shows.
const settle = Effect.sleep("30 millis")

it("keeps generation counters only for pending optimistic changes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const state = yield* Optimism.overlays
      yield* Effect.forEach(
        Array.from({ length: 32 }, (_, n) => Store.DataKey.make(String(n))),
        Optimism.arrived(state),
      )
      expect(HashMap.size(yield* Ref.get(state.epochs))).toBe(0)
    }),
  ))

it("keeps a later read that matches the optimistic value", () =>
  run(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const reject = yield* Deferred.make<void>()
      const server = { count: 1, loads: 0 }
      const page = Route.define({
        id: "home",
        key: () => "home",
        load: () =>
          Effect.sync(() => {
            server.loads++
            return server.count
          }),
        actions: ({ action }) => ({
          save: action({
            optimistic: ({ data }) => data + 1,
            run: () =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(reject)),
                Effect.andThen(Effect.fail("rechazado")),
              ),
          }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      const action = yield* Effect.forkChild(Effect.exit(router.act(page, "save", "/")))
      yield* Deferred.await(entered)
      expect(router.snapshot().screen).toMatchObject({ data: 2 })
      server.count = 2
      yield* router.store.expire(["home"])
      yield* eventually(() => server.loads >= 2)
      yield* settle
      expect(server.loads).toBe(2)
      yield* Deferred.succeed(reject, undefined)
      yield* Fiber.join(action)
      expect(router.snapshot().screen).toMatchObject({ data: 2 })
    }),
  ))

it.each(["when-ready", "immediate"] as const)("%s draws the optimistic change from the first Ready", (commit) =>
  run(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const total = Query.define("qa/total", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.succeed(1),
      })
      const one = Route.define({
        id: "one",
        query: () => Route.query(total, {}),
        actions: ({ action }) => ({
          save: action({
            optimistic: ({ data }) => data + 1,
            run: () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
          }),
        }),
      })
      const two = Route.define({ id: "two", commit, query: () => Route.query(total, {}) })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: one },
          { path: "/two", route: two },
        ]),
      })
      yield* router.firstScreen
      const action = yield* Effect.forkChild(router.act(one, "save", "/"))
      yield* Deferred.await(entered)
      const draws: unknown[] = []
      const unsubscribe = router.subscribe(({ screen }) => {
        if (screen._tag === "Ready" && screen.routeId === "two") draws.push(screen.data)
      })
      yield* router.navigate("/two")
      yield* eventually(() => draws.length > 0)
      yield* settle
      unsubscribe()
      yield* Fiber.interrupt(action)
      expect(draws.length).toBeGreaterThan(0)
      expect([...new Set(draws)]).toEqual([2])
    }),
  ),
)
