import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const platform = Layer.mergeAll(
  Store.layer.pipe(Layer.provideMerge(testCache)),
  headless,
  Navigation.layerMemory("https://app.test/"),
)
const settle = Effect.sleep("30 millis")

it("a refresh starts a new request when a prefetch for a rebound resource predates its save", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const state = { id: 1, version: 0, lockLayout: false }
      const fetchEntered = yield* Deferred.make<void>()
      const finishFetch = yield* Deferred.make<void>()
      const finishLayout = yield* Deferred.make<void>()
      const detail = Query.define("review/join-old", {
        args: { id: Schema.Number },
        success: Schema.Number,
        fetch: ({ id }) =>
          Effect.gen(function* () {
            const value = state.version
            if (id === 2) {
              yield* Deferred.succeed(fetchEntered, undefined)
              yield* Deferred.await(finishFetch)
            }
            return value
          }),
      })
      const shell = Route.define({
        id: "shell",
        key: () => "shell",
        load: () =>
          Effect.gen(function* () {
            if (state.lockLayout) yield* Deferred.await(finishLayout)
            return "shell"
          }),
      })
      const page = Route.define({
        id: "p",
        key: () => "p",
        load: () => Effect.sync(() => state.id),
        resources: ({ data }) => ({ detail: Route.query(detail, { id: data }) }),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                state.id = 2
                state.version = 1
                state.lockLayout = true
              }),
          }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout: shell, index: page }]) })
      yield* router.firstScreen
      yield* settle
      const prefetch = yield* Effect.forkChild(detail.get({ id: 2 }))
      yield* Deferred.await(fetchEntered)
      yield* router.act(page, "save", "/")
      yield* settle
      yield* Deferred.succeed(finishFetch, undefined)
      yield* Fiber.join(prefetch)
      yield* settle
      yield* Deferred.succeed(finishLayout, undefined)
      yield* settle
      expect(router.snapshot().screen).toMatchObject({ data: 2, resources: { detail: { value: 1 } } })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("a page and its resource share the result of a targeted refresh", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const calls: number[] = []
      const q = Query.define("review/page-and-resource", {
        success: Schema.Number,
        fetch: () => Effect.sync(() => calls.push(1)),
      })
      const page = Route.define({
        id: "p",
        query: () => Route.query(q, {}),
        resources: () => ({ same: Route.query(q, {}) }),
        actions: ({ action }) => ({
          save: action({ run: () => Effect.void, invalidates: () => [Route.query(q, {})] }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      calls.length = 0
      yield* router.act(page, "save", "/")
      yield* settle
      expect(calls.length).toBe(1)
      expect(router.snapshot().screen).toMatchObject({ data: 1, resources: { same: { value: 1 } } })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("a successful optimistic action without invalidates refreshes the page once", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const calls: number[] = []
      const q = Query.define("review/page-and-resource", {
        success: Schema.Number,
        fetch: () => Effect.sync(() => calls.push(1)),
      })
      const page = Route.define({
        id: "p",
        query: () => Route.query(q, {}),
        actions: ({ action }) => ({ save: action({ run: () => Effect.void, optimistic: ({ data }) => data + 1 }) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      calls.length = 0
      yield* router.act(page, "save", "/")
      yield* settle
      expect(calls.length).toBe(1)
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it.each(["view", "action"])("a destination waiting for its layout receives an invalidation from a %s", (via) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const state = { value: 0 }
      const loaded = yield* Deferred.make<void>()
      const finishLayout = yield* Deferred.make<void>()
      const pendientesTag = Query.tag("pendientes")
      const q = Query.define("review/pending", {
        success: Schema.Number,
        tags: () => [pendientesTag],
        fetch: () =>
          Effect.gen(function* () {
            const value = state.value
            yield* Deferred.succeed(loaded, undefined)
            return value
          }),
      })
      const page = Route.define({ id: "target", query: () => Route.query(q, {}) })
      const shell = Route.define({ id: "layout", load: () => Effect.as(Deferred.await(finishLayout), "layout") })
      const home = Route.define({
        id: "home",
        load: () => Effect.succeed("home"),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                state.value = 1
              }),
            invalidates: () => [pendientesTag],
          }),
        }),
      })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/p", layout: shell, index: page },
        ]),
      })
      yield* router.firstScreen
      const going = yield* Effect.forkChild(router.navigate("/p"))
      yield* Deferred.await(loaded)
      yield* settle
      if (via === "view") {
        state.value = 1
        yield* q.invalidate({})
      } else yield* router.act(home, "save", "/")
      yield* settle
      yield* Deferred.succeed(finishLayout, undefined)
      yield* Fiber.join(going)
      yield* settle
      expect(router.snapshot().screen).toMatchObject({ routeId: "target", data: 1 })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ),
)

it("a full refresh reads a newly bound resource even when its old value is still fresh", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const state = { id: 1, version: 0 }
      const quantity = Query.define("refresh/quantity", {
        args: { id: Schema.Number },
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Effect.sync(() => state.version),
      })
      const page = Route.define({
        id: "p",
        load: () => Effect.sync(() => state.id),
        resources: ({ data }) => ({ quantity: Route.query(quantity, { id: data }) }),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.sync(() => {
                state.id = 2
                state.version = 1
              }),
          }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* quantity.get({ id: 2 })
      yield* router.act(page, "save", "/")
      yield* Effect.promise(() =>
        expect.poll(() => router.snapshot().screen).toMatchObject({ data: 2, resources: { quantity: { value: 1 } } }),
      )
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))

it("a layout action refreshes only the sibling page whose current tag it named", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const antesTag = Query.tag("antes")
      const ahoraTag = Query.tag("ahora")
      const state = { tag: antesTag, a: 0, b: 0, shell: 0, invalidated: antesTag }
      const a = Route.define({
        id: "a",
        key: () => "a",
        load: () => Effect.sync(() => ++state.a),
        tags: () => [antesTag],
      })
      const b = Route.define({
        id: "b",
        key: () => "b",
        load: () => Effect.sync(() => ({ n: ++state.b, tag: state.tag })),
        tags: ({ data }) => [data.tag],
      })
      const shell = Route.define({
        id: "shell",
        key: () => "shell",
        load: () => Effect.sync(() => ++state.shell),
        actions: ({ action }) => ({
          save: action({ run: () => Effect.void, invalidates: () => [state.invalidated] }),
        }),
      })
      const routes = Route.tree([
        {
          path: "/shell",
          layout: shell,
          children: [
            { path: "a", route: a },
            { path: "b", route: b },
          ],
        },
      ])
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      yield* router.navigate("/shell/b")
      const initial = [state.a, state.b, state.shell]
      state.tag = ahoraTag
      yield* router.act(shell, "save", "/shell/a")
      yield* Effect.sleep("30 millis")
      expect([state.a, state.b, state.shell]).toEqual([initial[0], initial[1] + 1, initial[2]])
      expect(router.snapshot().screen).toMatchObject({ routeId: "b", data: { tag: ahoraTag } })
      yield* router.act(shell, "save", "/shell/a")
      yield* Effect.sleep("30 millis")
      expect(state.b).toBe(initial[1] + 1)
      state.invalidated = ahoraTag
      yield* router.act(shell, "save", "/shell/a")
      yield* Effect.sleep("30 millis")
      expect(state.b).toBe(initial[1] + 2)
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          Store.layer.pipe(Layer.provideMerge(testCache)),
          headless,
          Navigation.layerMemory("https://app.test/shell/a"),
        ),
      ),
    ),
  ))

it("a slow refresh cannot replay an earlier resource over a later save", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const state = { id: 1, version: 0, hold: false }
      const layoutDone = yield* Deferred.make<void>()
      const detail = Query.define("refresh/later", {
        args: { id: Schema.Number },
        success: Schema.Number,
        fetch: () => Effect.sync(() => state.version),
      })
      const layout = Route.define({
        id: "layout",
        load: () =>
          Effect.gen(function* () {
            if (state.hold) yield* Deferred.await(layoutDone)
            return "ok"
          }),
      })
      const page = Route.define({
        id: "p",
        load: () => Effect.sync(() => state.id),
        resources: ({ data }) => ({ detail: Route.query(detail, { id: data }) }),
        actions: ({ action }) => ({
          full: action({
            run: () =>
              Effect.sync(() => {
                state.id = 2
                state.version = 1
                state.hold = true
              }),
          }),
          specific: action({
            run: () =>
              Effect.sync(() => {
                state.version = 2
              }),
            invalidates: () => [Route.query(detail, { id: 2 })],
          }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout, index: page }]) })
      const expectDetail = (value: number) =>
        Effect.promise(() =>
          expect.poll(() => router.snapshot().screen).toMatchObject({ resources: { detail: { value } } }),
        )
      yield* router.firstScreen
      yield* router.act(page, "full", "/")
      yield* expectDetail(1)
      yield* router.act(page, "specific", "/")
      yield* expectDetail(2)
      yield* Deferred.succeed(layoutDone, undefined)
      yield* settle
      expect(router.snapshot().screen).toMatchObject({ resources: { detail: { value: 2 } } })
    }).pipe(Effect.scoped, Effect.provide(platform)),
  ))
