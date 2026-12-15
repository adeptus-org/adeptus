import { Effect, Layer, Option, PubSub, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { dependenciesOf } from "../support/inspect"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it("refreshes the visible no-store page when its child changes and releases that dependency on leaving", () => {
  let loads = 0
  const price = Query.define("no-store-screen/price", {
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () => Effect.succeed(1),
  })
  const summary = Query.define("no-store-screen/summary", {
    success: Schema.Number,
    fetch: (_, { respond }) =>
      Effect.gen(function* () {
        loads++
        respond(new Headers({ "cache-control": "no-store" }))
        return yield* Effect.orDie(price.get({}))
      }),
  })
  const page = Route.define({ id: "summary", query: () => Route.query(summary, {}) })
  const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
  const routes = Route.tree([
    { path: "/", route: page },
    { path: "/other", route: other },
  ])
  const platform = Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))

  return Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const dependency = Store.key(yield* price.keyOfEffect({}), Schema.Number)
      const parent = yield* summary.keyOfEffect({})
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      const original = router.snapshot().screen
      expect(original).toMatchObject({ _tag: "Ready", routeId: "summary", data: 1 })
      expect(store.peek(parent)).toEqual(Option.none())

      // This screen outlives the Store's idle collection interval.
      yield* TestClock.adjust("10 minutes")
      yield* store.set(dependency, 2)
      yield* TestClock.adjust("1 second")
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Ready",
        routeId: "summary",
        screenId: original.screenId,
        data: 2,
      })
      expect(store.peek(parent)).toEqual(Option.none())

      yield* router.navigate("/other")
      const expirations = yield* store.expirations
      const atDeparture = loads
      yield* store.set(dependency, 3)
      yield* TestClock.adjust("1 second")
      expect(yield* PubSub.takeUpTo(expirations, Number.POSITIVE_INFINITY)).not.toContain(parent)
      expect(loads).toBe(atDeparture)
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", routeId: "other" })
      yield* TestClock.adjust("10 minutes")
      expect(yield* dependenciesOf(store, parent)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(platform), Effect.provide(TestClock.layer())),
  )
})
