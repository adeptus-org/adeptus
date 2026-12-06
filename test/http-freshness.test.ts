// A query without a staleTime is reused for as long as its response says, and a load
// built from queries for no longer than they are: no time of its own past theirs.
import { Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import type { AnyRoute, RouterService } from "../src/router"

/** A query over a fake HTTP API: each answer carries the Cache-Control it is given. */
function api(cacheControl: string | null) {
  const fetches: Array<string> = []
  class Item extends Query.Service<Item>()(`test/http/Item/${cacheControl}`, {
    args: { id: Schema.String },
    success: Schema.String,
  }) {
    static readonly layer = this.toLayer(({ id }, { respond }) =>
      Effect.sync(() => {
        fetches.push(id)
        if (cacheControl) respond(new Headers({ "cache-control": cacheControl }))
        return `item ${id} #${fetches.length}`
      })
    )
  }
  return { fetches, Item }
}

const withClock = <A, R>(body: Effect.Effect<A, unknown, R>, layer: Layer.Layer<any>) =>
  Effect.runPromise(Effect.gen(function*() {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    return yield* body
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, layer)), Effect.provide(TestClock.layer())) as Effect.Effect<A, unknown, never>)

describe("a query without a staleTime", () => {
  it("is fresh for what its response's max-age says", async () => {
    const { fetches, Item } = api("max-age=10")
    await withClock(Effect.gen(function*() {
      yield* Item.get({ id: "1" })
      yield* Effect.sleep("5 seconds")
      yield* Item.get({ id: "1" })
      expect(fetches).toEqual(["1"])
      yield* Effect.sleep("6 seconds")
      yield* Item.get({ id: "1" })
      expect(fetches).toEqual(["1", "1"])
    }), Item.layer)
  })

  it("whose response says nothing is asked again on each read: the browser's HTTP cache decides", async () => {
    const { fetches, Item } = api(null)
    await withClock(Effect.gen(function*() {
      yield* Item.get({ id: "1" })
      yield* Item.get({ id: "1" })
      expect(fetches).toEqual(["1", "1"])
    }), Item.layer)
  })
})

describe("a load built from queries", () => {
  const navigating = (Item: ReturnType<typeof api>["Item"], body: (router: RouterService<AnyRoute>, loads: { count: number }) => Effect.Effect<void, unknown>) => {
    const loads = { count: 0 }
    const page = Route.define("/p/:id", {
      id: "p",
      params: Schema.Struct({ id: Schema.String }),
      staleTime: "1 minute",
      load: ({ params }) =>
        Route.output(Schema.String, Effect.suspend(() => {
          loads.count++
          return Effect.map(Item.get({ id: params.id }), (item) => `page of ${item}`)
        })),
    })
    const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
    return withClock(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/")
      const router = yield* Router.make({ routes: [home, page] }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
      yield* body(router, loads)
    }), Item.layer)
  }

  it("is fresh for no longer than the queries it read, whatever its own staleTime", async () => {
    const { fetches, Item } = api("max-age=5")
    await navigating(Item, (router, loads) => Effect.gen(function*() {
      yield* router.navigate("/p/1")
      yield* router.navigate("/")
      // Within the item's 5 seconds: the page is drawn from the store, nothing runs.
      yield* router.navigate("/p/1")
      expect({ loads: loads.count, fetches: fetches.length }).toEqual({ loads: 1, fetches: 1 })
      yield* router.navigate("/")
      yield* Effect.sleep("6 seconds")
      // Past them, though the page's own minute is not over: built again, and the item asked again.
      yield* router.navigate("/p/1")
      yield* Effect.sleep("10 millis")
      expect(fetches.length).toBe(2)
      expect(loads.count).toBe(2)
    }))
  })

  it("that read a no-store answer is kept by nobody: each visit builds it again", async () => {
    const { fetches, Item } = api("no-store")
    await navigating(Item, (router, loads) => Effect.gen(function*() {
      yield* router.navigate("/p/1")
      const shown = router.snapshot().screen
      expect(shown._tag === "Ready" && shown.data).toBe("page of item 1 #1")
      expect(router.store.peek(shown._tag === "Ready" ? shown.key : "", Infinity)).toBeNull()
      yield* router.navigate("/")
      yield* router.navigate("/p/1")
      expect({ loads: loads.count, fetches: fetches.length }).toEqual({ loads: 2, fetches: 2 })
    }))
  })
})
