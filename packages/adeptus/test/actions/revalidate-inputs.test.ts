import { Deferred, Effect, Fiber, Layer, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { FormAction, Query, Route } from "../../src"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"
import { memoryCache, testCache, testCacheMode } from "../support/defaults"

const settle = TestClock.adjust("1 millis")

it.effect("a later save does not join the previous cycle's slow input or let it replace the latest screen", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(0)
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const value = Query.define("save/race/input", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () =>
        Effect.gen(function* () {
          const revision = yield* Ref.get(db)
          yield* Effect.when(
            Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)),
            Effect.succeed(revision === 1),
          )
          return revision
        }),
    })
    const page = Page.define({
      path: "/",
      load: () => value.get({}),
      actions: ({ action }) => ({
        save: action({ run: () => Ref.update(db, (version) => version + 1) }),
      }),
      view: (_, ui) => ui.el("p", {}),
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: memoryCache })
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Deferred.isDone(started)).toBe(true)
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
    yield* Deferred.succeed(release, undefined)
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect("a redirect after a save revalidates the destination's cached inputs", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(1)
    const base = Query.define("save/redirect/base", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.get(db),
    })
    const home = Page.define({ path: "/", load: () => base.get({}), view: (_, ui) => ui.el("p", {}) })
    const edit = Page.define({
      path: "/edit",
      actions: { save: FormAction.define({ input: Schema.Struct({}), success: Schema.String, error: Schema.Never }) },
      view: (_, ui) => ui.el("p", {}),
    })
    const transport = Layer.succeed(FormAction.Fetch, async () =>
      Response.json(
        { _tag: "Success", value: "saved" },
        { headers: { location: "/", "content-type": "application/vnd.adeptus.action+json" } },
      ),
    )
    const router = yield* Testing.router(App.define({ pages: [home, edit] }), {
      services: Layer.merge(memoryCache, transport),
    })
    yield* router.navigate("/edit")
    yield* Ref.set(db, 2)
    yield* router.act(edit, "save", "/edit")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ href: "/", data: 2 })
  }),
)

it.effect("a composed query refreshes hidden inputs, including when the action cannot name its targets", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(1)
    const stock = Query.define("save/hidden/item", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.get(db),
    })
    const summary = Query.define("save/hidden/summary", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Effect.orDie(stock.get({})),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(summary, {}),
      actions: ({ action }) => ({
        save: action({
          run: () => Ref.set(db, 2),
          optimistic: ({ data }) => data + 1,
        }),
        again: action({
          run: () => Ref.set(db, 3),
          invalidates: () => {
            throw new Error("unknown targets")
          },
        }),
      }),
      view: (_, ui) => ui.el("p", {}),
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: memoryCache })
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
    yield* router.act(page, "again", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 3 })
  }),
)

it.effect("an empty invalidation still reconciles the optimistic key, without forcing other visible queries", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(0)
    const analytics = yield* Ref.make(0)
    const count = Query.define("save/empty", { success: Schema.Number, staleTime: "1 hour", fetch: () => Ref.get(db) })
    const visits = Query.define("save/unrelated", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () => Ref.updateAndGet(analytics, (n) => n + 1),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(count, {}),
      resources: () => ({ visits: Route.query(visits, {}) }),
      actions: ({ action }) => ({
        save: action({ run: () => Ref.set(db, 42), optimistic: () => 1, invalidates: () => [] }),
      }),
      view: (_, ui) => ui.el("p", {}),
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: memoryCache })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 42 })
    expect(yield* Ref.get(analytics)).toBe(1)
  }),
)

it.effect("revalidates the actual inputs of a free loader after each unqualified save", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(1)
    const requests: RequestCache[] = []
    const stock = Query.define("save/stock", {
      success: Schema.Number,
      staleTime: "5 minutes",
      fetch: (_, { cache }) =>
        Effect.andThen(
          Effect.sync(() => requests.push(cache)),
          Ref.get(db),
        ),
    })
    const page = Page.define({
      path: "/",
      load: () => stock.get({}),
      actions: ({ action }) => ({
        increment: action({ run: () => Ref.update(db, (n) => n + 1) }),
      }),
      view: ({ data }, ui) => ui.el("p", {}, String(data)),
    })
    const away = Page.define({ path: "/away", view: (_, ui) => ui.el("p", {}) })
    const router = yield* Testing.router(App.define({ pages: [page, away] }), { services: memoryCache })
    for (const data of [2, 3]) {
      yield* router.act(page, "increment", "/")
      yield* settle
      expect((yield* router.state).screen).toMatchObject({ data })
    }
    yield* router.navigate("/away")
    yield* router.navigate("/")
    expect((yield* router.state).screen).toMatchObject({ data: 3 })
    expect(requests).toEqual(["default", "no-cache", "no-cache"])
  }),
)

it.effect("a confirmed optimistic projection stays current across a diamond and a shared resource", () =>
  Effect.gen(function* () {
    const db = yield* Ref.make(1)
    const calls = yield* Ref.make(0)
    const started = yield* Deferred.make<void>()
    const finish = yield* Deferred.make<void>()
    const stock = Query.define("save/diamond/stock", {
      success: Schema.Number,
      staleTime: "5 minutes",
      fetch: () =>
        Effect.andThen(
          Ref.update(calls, (n) => n + 1),
          Ref.get(db),
        ),
    })
    class Left extends Query.Service<Left>()("save/diamond/left", {
      success: Schema.Number,
      staleTime: "5 minutes",
    }) {}
    const right = Query.define("save/diamond/right", {
      success: Schema.Number,
      staleTime: "5 minutes",
      fetch: () => Effect.orDie(stock.get({})),
    })
    const summary = Query.define("save/diamond/summary", {
      success: Schema.Number,
      staleTime: "5 minutes",
      fetch: () =>
        Effect.gen(function* () {
          const a = yield* Effect.orDie(Left.get({}))
          const b = yield* Effect.orDie(right.get({}))
          return a + b
        }),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(summary, {}),
      resources: () => ({ stock: Route.query(stock, {}) }),
      actions: ({ action }) => ({
        save: action({
          run: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(finish)
              yield* Ref.set(db, 2)
            }),
          optimistic: ({ data }) => data + 2,
        }),
      }),
      view: ({ data }, ui) => ui.el("p", {}, String(data)),
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), {
      services: Left.toLayer(() => Effect.orDie(stock.get({}))).pipe(Layer.provideMerge(testCache)),
    })
    yield* settle
    const save = yield* Effect.forkChild(router.act(page, "save", "/"))
    yield* Deferred.await(started)
    expect((yield* router.state).screen).toMatchObject({ data: 4 })
    yield* Ref.set(calls, 0)
    yield* Deferred.succeed(finish, undefined)
    yield* Fiber.join(save)
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 4, resources: { stock: { value: 2 } } })
    // Left, right and the resource read sequentially. Only a retaining
    // cache can answer the latter two from the first fresh validation.
    expect(yield* Ref.get(calls)).toBe(testCacheMode ? 1 : 3)
  }),
)

it.effect("explicit targets refresh only their dependents; an empty list skips unrelated reads", () =>
  Effect.gen(function* () {
    const reads: string[] = []
    const item = (id: string) =>
      Query.define("save/selected/" + id, {
        success: Schema.Number,
        staleTime: "5 minutes",
        fetch: () => Effect.sync(() => reads.push(id)),
      })
    const a = item("a")
    const b = item("b")
    const page = Page.define({
      path: "/",
      load: () => Effect.all([a.get({}), b.get({})]),
      actions: ({ action }) => ({
        one: action({ run: () => Effect.void, invalidates: () => [a] }),
        none: action({ run: () => Effect.void, invalidates: () => [] }),
      }),
      view: (_, ui) => ui.el("p", {}),
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: memoryCache })
    yield* router.act(page, "one", "/")
    yield* settle
    expect(reads).toEqual(["a", "b", "a"])
    yield* router.act(page, "none", "/")
    yield* settle
    expect(reads).toEqual(["a", "b", "a"])
  }),
)

it.effect("a redirect reads a destination query once for its layout, page and resource", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const item = Query.define("save/redirect/shared", {
      success: Schema.Number,
      fetch: () => Ref.updateAndGet(calls, (count) => count + 1),
    })
    const query = () => Route.query(item, {})
    const home = Page.define({
      path: "/",
      query,
      resources: () => ({ same: query() }),
      view: (_, ui) => ui.el("p", {}),
    })
    const layout = App.layout({
      path: "/",
      pages: [home],
      query,
      view: (_, ui) => ui.el("div", {}, ui.outlet()),
    })
    const edit = Page.define({
      path: "/edit",
      actions: { save: FormAction.define({ input: Schema.Struct({}), success: Schema.String, error: Schema.Never }) },
      view: (_, ui) => ui.el("p", {}),
    })
    const transport = Layer.succeed(FormAction.Fetch, async () =>
      Response.json(
        { _tag: "Success", value: "saved" },
        { headers: { location: "/", "content-type": "application/vnd.adeptus.action+json" } },
      ),
    )
    const router = yield* Testing.router(App.define({ pages: [layout, edit] }), {
      services: Layer.merge(testCache, transport),
      url: "/edit",
    })
    yield* router.act(edit, "save", "/edit")
    yield* settle
    expect(yield* Ref.get(calls)).toBe(1)
    expect((yield* router.state).screen).toMatchObject({
      href: "/",
      data: 1,
      layouts: [{ data: 1 }],
      resources: { same: { value: 1 } },
    })
  }),
)
