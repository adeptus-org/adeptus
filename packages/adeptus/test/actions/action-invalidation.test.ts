// What an action names in `invalidates` is made old when the action is saved, on
// screen or not: a later visit never takes an answer from before the change as fresh.
import { Effect, Layer, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { RouterService, RoutesOfTree } from "../../src"
import { storeLayer } from "../support/defaults"
import { headless } from "../support/headless"

const counterTag = Query.tag("counter")

function fixture() {
  const server = { count: 0 }
  const failNext = { load: false }
  const counter = Route.define({
    id: "counter",
    key: () => "counter",
    tags: () => [counterTag],
    staleTime: "1 hour",
    // Reads the server as it starts, and answers a while later: a change saved
    // meanwhile is not in its answer.
    load: () =>
      Effect.suspend(() => {
        if (failNext.load) {
          failNext.load = false
          return Effect.andThen(Effect.sleep("50 millis"), Effect.fail("offline" as const))
        }
        const count = server.count
        return Effect.as(Effect.sleep("50 millis"), count)
      }),
    actions: ({ action }) => ({
      bump: action({
        run: () => Effect.sync(() => ++server.count).pipe(Effect.delay("5 millis")),
        invalidates: () => [counterTag],
      }),
    }),
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    server,
    failNext,
    routes: Route.tree([
      { path: "/counter", route: counter },
      { path: "/", route: home },
    ]),
  }
}
type F = ReturnType<typeof fixture>
type R = RoutesOfTree<F["routes"]>

const run = <A>(body: (router: RouterService<R>, f: F) => Effect.Effect<A, unknown>) => {
  const f = fixture()
  const program = Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/counter")
    const router = yield* Router.make({ routes: f.routes }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.sleep("80 millis")
    return yield* body(router, f)
  })
  const services = storeLayer.pipe(
    Layer.provideMerge(KeyValueStore.layerMemory),
    Layer.merge(headless),
    Layer.provideMerge(TestClock.layer()),
  )
  return Effect.runPromise(Effect.scoped(Effect.provide(program, services)))
}

const bump = () => {
  const data = new FormData()
  data.set("intent", "bump")
  return data
}
const shown = (router: RouterService<R>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.data : screen._tag
}

describe("an action's invalidates, over a key on screen", () => {
  it("two saves in a row: the screen and the next visit show the second", () =>
    run((router, f) =>
      Effect.gen(function* () {
        expect(shown(router)).toBe(0)
        yield* router.submit("/counter", bump())
        // The first save's load is under way, with the server at 1, when the second is saved.
        yield* Effect.sleep("10 millis")
        yield* router.submit("/counter", bump())
        yield* Effect.sleep("200 millis")
        expect(f.server.count).toBe(2)
        expect(shown(router)).toBe(2)
        yield* router.navigate("/")
        yield* router.navigate("/counter")
        yield* Effect.sleep("150 millis")
        expect(shown(router)).toBe(2)
      }),
    ))

  it("a save whose refresh fails: the next visit loads again", () =>
    run((router, f) =>
      Effect.gen(function* () {
        f.failNext.load = true
        yield* router.submit("/counter", bump())
        yield* Effect.sleep("150 millis")
        yield* router.navigate("/")
        yield* router.navigate("/counter")
        yield* Effect.sleep("150 millis")
        expect(shown(router)).toBe(1)
      }),
    ))
})

describe("the screen refresh after a save", () => {
  const shellTag = Query.tag("shell")
  const pageTag = Query.tag("page")
  const collectionTag = Query.tag("collection")
  const detailsTag = Query.tag("details")
  const elsewhereTag = Query.tag("elsewhere")
  // What an action names is what loads again, of what is on screen: each key once. One
  // that names nothing cannot say what it changed, and the whole screen loads again.
  it.each([
    {
      reason: "invalidates the page and layout keys",
      names: Option.some([shellTag, pageTag]),
      loaded: ["page", "shell"],
    },
    { reason: "invalidates a shared tag", names: Option.some([collectionTag]), loaded: ["page", "shell"] },
    { reason: "invalidates a visible resource's tag", names: Option.some([detailsTag]), loaded: ["detail"] },
    { reason: "invalidates a visible no-store key", names: Option.some([pageTag]), noStore: true, loaded: ["page"] },
    { reason: "invalidates a tag with no visible entry", names: Option.some([elsewhereTag]), loaded: [] },
    { reason: "names nothing", names: Option.none(), loaded: ["detail", "page", "shell"] },
  ])("loads again what it made old on screen when the action $reason", ({ names, noStore, loaded }) =>
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const loads: Array<string> = []
      const detail = Query.define("test/action-invalidation/detail", {
        success: Schema.String,
        tags: () => [detailsTag],
        staleTime: "1 hour",
        fetch: () => Effect.sync(() => (loads.push("detail"), "detail")),
      })
      const shell = Route.define({
        id: "shell",
        key: () => "shell",
        tags: () => [shellTag, collectionTag],
        staleTime: "1 hour",
        load: () => Effect.sync(() => (loads.push("shell"), "shell")),
      })
      const page = Route.define({
        id: "page",
        key: () => "page",
        tags: () => [pageTag, collectionTag],
        freshness: "http",
        load: ({ respond }) =>
          Effect.sync(() => {
            respond?.(new Headers({ "cache-control": noStore ? "no-store" : "max-age=3600" }))
            loads.push("page")
            return "page"
          }),
        resources: () => ({ detail: Route.query(detail, {}) }),
        actions: ({ action }) => ({
          save: action(
            Option.match(names, {
              onNone: () => ({ run: () => Effect.succeed("saved") }),
              onSome: (names) => ({ run: () => Effect.succeed("saved"), invalidates: () => names }),
            }),
          ),
        }),
      })
      const store = yield* Store.Store
      const memory = yield* Navigation.makeMemory("https://app.test/s/p")
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/s", layout: shell, children: [{ path: "p", route: page }] }]),
      }).pipe(Store.provide(store), Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* Effect.sleep("20 millis")
      if (noStore) expect(Option.isNone(router.store.peek("page"))).toBe(true)
      loads.length = 0
      const data = new FormData()
      data.set("intent", "save")
      yield* router.submit("/s/p", data)
      yield* Effect.sleep("50 millis")
      expect(loads.toSorted()).toEqual(loaded)
    }).pipe(
      Effect.scoped,
      Effect.provide(
        storeLayer.pipe(
          Layer.provideMerge(KeyValueStore.layerMemory),
          Layer.merge(headless),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
      Effect.runPromise,
    ),
  )
})
