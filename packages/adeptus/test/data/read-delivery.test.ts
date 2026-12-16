import { Deferred, Effect, Fiber, Layer, Option, Ref, Schema, SchemaGetter, Stream, SubscriptionRef } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { FormAction, Journal, Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { executionOf, Producing } from "../../src/core/loads/Execution"
import * as Navigation from "../../src/navigation"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"
import { headless } from "../support/headless"

const policies = [
  { name: "none", cache: Cache.none },
  { name: "memory", cache: Cache.memory },
  { name: "storage", cache: Cache.storage(KeyValueStore.layerMemory) },
]
const settle = TestClock.adjust(1)
const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})

it.effect.each(policies)("$name: execution identity stays local to the published write", ({ cache }) =>
  Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const key = Store.key("delivery/origin", Schema.String)
    const started = yield* Deferred.make<symbol | undefined>()
    const answer = yield* store.read(key.name, {
      schema: Schema.String,
      force: true,
      staleMillis: 60000,
      load: Effect.gen(function* () {
        yield* Deferred.succeed(started, yield* Producing)
        return "same"
      }),
    })
    const execution = yield* Deferred.await(started)
    expect(typeof execution).toBe("symbol")
    expect(executionOf(answer)).toBeUndefined()
    const peek = () => store.peek(key.name)
    if (cache === Cache.none) {
      expect(peek()).toEqual(Option.none())
      return
    }
    const published = Option.getOrThrow(peek())
    expect(executionOf(published)).toBe(execution)
    expect(executionOf(structuredClone(published))).toBeUndefined()
    expect(executionOf({ ...published })).toBeUndefined()
    yield* store.set(key, "same")
    expect(executionOf(Option.getOrThrow(peek()))).toBeUndefined()
  }).pipe(Effect.provide(Store.ports(cache))),
)

it.effect.each(policies)("$name: a redirect checks every destination's success contract", ({ cache }) =>
  Effect.gen(function* () {
    const title = Query.define("same", { success: Schema.String, fetch: () => Effect.succeed("title") })
    const score = Query.define("same", { success: Schema.Number, fetch: () => Effect.succeed(7) })
    const home = Page.define({ path: "/", query: () => Route.query(score, {}), view })
    const layout = App.layout({
      path: "/",
      query: () => Route.query(title, {}),
      pages: [home],
      view: (_, ui) => ui.el("div", {}, ui.outlet()),
    })
    const edit = Page.define({
      path: "/edit",
      actions: { save: FormAction.define({ input: Schema.Struct({}), success: Schema.String, error: Schema.Never }) },
      view,
    })
    const transport = Layer.succeed(FormAction.Fetch, async () =>
      Response.json(
        { _tag: "Success", value: "saved" },
        { headers: { location: "/", "content-type": "application/vnd.adeptus.action+json" } },
      ),
    )
    const router = yield* Testing.router(App.define({ pages: [layout, edit] }), {
      services: Layer.merge(Store.ports(cache), transport),
      url: "/edit",
    })
    yield* router.act(edit, "save", "/edit")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
  }),
)

it.effect("an older unrelated save cannot weaken an in-flight revalidation in another router", () =>
  Effect.gen(function* () {
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(Cache.none)))
    const active = yield* Ref.make(false)
    const saved = yield* Ref.make(false)
    const tag = Query.tag("other")
    const entered = yield* Deferred.make<void>(),
      proceed = yield* Deferred.make<void>(),
      fetching = yield* Deferred.make<void>(),
      finish = yield* Deferred.make<void>()
    const item = Query.define("item", {
      success: Schema.Number,
      fetch: (_, ctx) =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(saved))) return 1
          yield* Deferred.succeed(fetching, undefined)
          yield* Deferred.await(finish)
          return ctx.cache === "no-cache" ? 2 : 1
        }),
    })
    const a = Page.define({
      path: "/a",
      query: () => Route.query(item, {}),
      actions: ({ action }) => ({
        save: action({ run: () => Ref.set(saved, true), invalidates: () => [Route.query(item, {})] }),
      }),
      view,
    })
    const b = Page.define({
      path: "/b",
      load: {
        tags: () => [tag],
        run: () =>
          Effect.gen(function* () {
            if (!(yield* Ref.get(active))) return 0
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(proceed)
            return yield* item.get({})
          }),
      },
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(active, true), invalidates: () => [tag] }) }),
      view,
    })
    const first = yield* Testing.router(App.define({ pages: [a] }), { services, url: "/a" })
    const second = yield* Testing.router(App.define({ pages: [b] }), { services, url: "/b" })
    yield* second.act(b, "save", "/b")
    yield* Deferred.await(entered)
    yield* first.act(a, "save", "/a")
    yield* Deferred.await(fetching)
    yield* Deferred.succeed(proceed, undefined)
    yield* settle
    yield* Deferred.succeed(finish, undefined)
    yield* settle
    expect((yield* first.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect("a targeted save cannot revoke a resource that has not been bound yet", () =>
  Effect.gen(function* () {
    const id = yield* Ref.make(1)
    const release = yield* Deferred.make<void>(),
      entered = yield* Deferred.make<void>()
    const item = Query.define("detail", {
      args: { id: Schema.Number },
      success: Schema.Number,
      fetch: ({ id }) => Effect.succeed(id),
    })
    const detail = (id: number) => Route.query(item, { id })
    const page = Page.define({
      path: "/",
      load: () =>
        Effect.gen(function* () {
          const value = yield* Ref.get(id)
          if (value === 2) {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
          }
          return value
        }),
      resources: ({ data }) => ({ same: detail(data) }),
      actions: ({ action }) => ({
        save: action({ run: () => Ref.set(id, 2) }),
        other: action({ run: () => Effect.void, invalidates: () => [detail(1), detail(2)] }),
      }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* Deferred.await(entered)
    yield* router.act(page, "other", "/")
    yield* settle
    yield* Deferred.succeed(release, undefined)
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2, resources: { same: { _tag: "Ready", value: 2 } } })
  }),
)

it.effect("a failed first binding still answers to its argument tags", () =>
  Effect.gen(function* () {
    const id = yield* Ref.make(1),
      offline = yield* Ref.make(true)
    const tag = Query.tag("recovered")
    const item = Query.define("tags", {
      args: { id: Schema.Number },
      success: Schema.Number,
      error: Schema.String,
      tags: ({ id }) => (id === 2 ? [tag] : []),
      fetch: ({ id }) =>
        Effect.gen(function* () {
          if (id === 2 && (yield* Ref.get(offline))) return yield* Effect.fail("offline")
          return id
        }),
    })
    const page = Page.define({
      path: "/",
      load: () => Ref.get(id),
      resources: ({ data }) => ({ same: Route.query(item, { id: data }) }),
      actions: ({ action }) => ({
        save: action({ run: () => Ref.set(id, 2) }),
        restore: action({ run: () => Ref.set(offline, false), invalidates: () => [tag] }),
      }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ resources: { same: { _tag: "Failed" } } })
    yield* router.act(page, "restore", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ resources: { same: { _tag: "Ready", value: 2 } } })
  }),
)

it.effect("two existing bindings converging during one save get the same answer", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0),
      flag = yield* Ref.make(false)
    const item = Query.define("item", {
      args: { id: Schema.Number },
      success: Schema.Number,
      fetch: ({ id }) => (id === 1 ? Ref.updateAndGet(calls, (n) => n + 1) : Effect.succeed(100)),
    })
    const page = Page.define({
      path: "/",
      load: () => Ref.get(flag),
      resources: ({ data }) => ({ a: Route.query(item, { id: 1 }), b: Route.query(item, { id: data ? 1 : 2 }) }),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(flag, true) }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ resources: { a: { value: 2 }, b: { value: 2 } } })
    expect(yield* Ref.get(calls)).toBe(2)
  }),
)

it.effect.each(policies)("$name: consecutive gets in a loader do not invalidate their own attempt", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0),
      active = yield* Ref.make(false)
    const item = Query.define("item", { success: Schema.Number, fetch: () => Ref.updateAndGet(calls, (n) => n + 1) })
    const page = Page.define({
      path: "/",
      load: () =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(active))) return 0
          yield* item.get({})
          return yield* item.get({})
        }),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(active, true) }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* router.act(page, "save", "/")
    yield* settle
    expect(yield* Ref.get(calls)).toBe(2)
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect.each(policies)("$name: expiry between consecutive reads invalidates the enclosing attempt", ({ cache }) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const item = Query.define("changing", {
      success: Schema.Number,
      fetch: () => Ref.updateAndGet(calls, (n) => n + 1),
    })
    const page = Page.define({
      path: "/",
      load: () =>
        Effect.gen(function* () {
          const first = yield* item.get({})
          if (first === 1) yield* item.invalidate({})
          return [first, yield* item.get({})]
        }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(cache) })
    yield* settle
    const { screen } = yield* router.state
    expect(screen).toMatchObject({ data: [expect.any(Number), expect.any(Number)] })
    expect(screen).not.toMatchObject({ data: [1, 2] })
  }),
)

it.effect("a suspended argument encoder does not delay an independent resource", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>(),
      block = yield* Deferred.make<void>(),
      entered = yield* Deferred.make<void>()
    const id = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((x) => x),
        encode: SchemaGetter.transformEffect((x) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(block)
            return x
          }),
        ),
      }),
    )
    const slow = Query.define("slow", { args: { id }, success: Schema.Number, fetch: () => Effect.succeed(2) })
    const fast = Query.define("fast", {
      success: Schema.Number,
      fetch: () => Effect.as(Deferred.succeed(started, undefined), 1),
    })
    const page = Page.define({
      path: "/",
      load: () => Effect.succeed(1),
      resources: () => ({ slow: Route.query(slow, { id: "slow" }), fast: Route.query(fast, {}) }),
      view,
    })
    const making = yield* Effect.forkChild(
      Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) }),
    )
    yield* Deferred.await(entered)
    yield* settle
    const ready = yield* Deferred.isDone(started)
    yield* Deferred.succeed(block, undefined)
    yield* Fiber.join(making)
    expect(ready).toBe(true)
  }),
)

it.effect.each(["toString", "constructor"])("a loader named %s refreshes without resources", (key) =>
  Effect.gen(function* () {
    const n = yield* Ref.make(1)
    const page = Page.define({
      path: "/",
      load: { key: () => key, run: () => Ref.get(n) },
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(n, 2) }) }),
      view,
    })
    const router = yield* Testing.router(App.define({ pages: [page] }), { services: Store.ports(Cache.none) })
    yield* router.act(page, "save", "/")
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: 2 })
  }),
)

it.effect.each(policies)("$name: the primary source follows a successful background hydration read", ({ cache }) =>
  Effect.gen(function* () {
    const item = Query.define("aged-test", {
      success: Schema.String,
      staleTime: "1 minute",
      fetch: () => Effect.succeed("fresh"),
    })
    const key = yield* item.keyOfEffect({})
    const page = Route.define({ id: "age", query: () => Route.query(item, {}) })
    const router = yield* Router.make({
      routes: Route.tree([{ path: "/", route: page }]),
      hydrate: {
        identity: "",
        entries: [
          {
            key,
            query: item.definition.name,
            result: { _tag: "Success", value: "old" },
            lifetime: { freshFor: 0, usableFor: null },
            becameStale: true,
          },
        ],
      },
    })
    yield* router.firstScreen
    yield* settle
    expect(router.snapshot()).toMatchObject({ screen: { data: "fresh" }, source: "network" })
  }).pipe(Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://test/"), Store.ports(cache)))),
)

it.effect("a navigation joining a preload does not report a cache hit", () =>
  Effect.gen(function* () {
    const journal = yield* Journal.make()
    const entered = yield* Deferred.make<void>(),
      release = yield* Deferred.make<void>()
    const home = Route.define({ id: "home" })
    const slow = Route.define({
      id: "slow",
      load: () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(release)
          return 1
        }),
    })
    const router = yield* Router.make({
      routes: Route.tree([
        { path: "/", route: home },
        { path: "/slow", route: slow },
      ]),
    }).pipe(Effect.provideService(Journal.RouterJournal, journal))
    yield* router.firstScreen
    const preload = yield* Effect.forkChild(router.preload("/slow"))
    yield* Deferred.await(entered)
    const navigation = yield* Effect.forkChild(router.navigate("/slow"))
    yield* settle
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(preload)
    yield* Fiber.join(navigation)
    const events = yield* journal.events
    expect(events.filter((e) => e._tag === "LoaderStarted" && e.route === "slow")).toHaveLength(1)
    const joined = events.find((e) => e._tag === "LoadJoined")
    expect(joined).toMatchObject({ route: "slow" })
    if (joined) {
      expect(
        Journal.causalChain(events, joined).some((event) => event._tag === "LoaderStarted" && event.route === "slow"),
      ).toBe(true)
    }
    expect(events.filter((e) => e._tag === "CacheHit" && e.route === "slow")).toHaveLength(0)
  }).pipe(Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://test/"), Store.ports(Cache.none)))),
)

it.effect.each(policies.slice(1))(
  "$name: a Store.set during a save does not inherit its resource refresh",
  ({ cache }) =>
    Effect.gen(function* () {
      const saving = yield* Ref.make(false)
      const started = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const calls = yield* Ref.make(0)
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const encodings = yield* Ref.make(0)
      const id = Schema.Number.pipe(
        Schema.decodeTo(Schema.Number, {
          decode: SchemaGetter.transform((x) => x),
          encode: SchemaGetter.transformEffect((x) =>
            Effect.gen(function* () {
              if (x === 2 && (yield* Ref.get(saving))) {
                yield* Ref.update(encodings, (n) => n + 1)
                yield* Deferred.succeed(entered, undefined)
                yield* Deferred.await(release)
              }
              return x
            }),
          ),
        }),
      )
      const label = Query.define("delivery/label", {
        args: { id },
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: ({ id }) => (id === 2 ? Ref.updateAndGet(calls, (n) => n + 1) : Effect.succeed(0)),
      })
      const page = Route.define({
        id: "editor",
        load: {
          key: () => "selection",
          success: Schema.Number,
          run: () =>
            Effect.gen(function* () {
              if (yield* Ref.get(saving)) {
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(resume)
              }
              return 1
            }),
        },
        resources: ({ data }) => ({ label: Route.query(label, { id: data }) }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(saving, true) }) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      yield* settle
      yield* label.get({ id: 2 })
      yield* router.act(page, "save", "/")
      yield* Deferred.await(started)
      yield* router.store.set(Store.key("selection", Schema.Number), 2)
      yield* Deferred.await(entered)
      yield* Deferred.succeed(resume, undefined)
      yield* settle
      yield* Deferred.succeed(release, undefined)
      yield* settle
      expect(yield* Ref.get(encodings)).toBe(1)
      expect(yield* Ref.get(calls)).toBe(1)
      expect(router.snapshot().screen).toMatchObject({ data: 2, resources: { label: { value: 1 } } })
    }).pipe(Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://test/"), Store.ports(cache)))),
)

it.effect.each(
  policies.flatMap((policy) =>
    [
      "single",
      "replace",
      "later failure",
      "later success",
      "invalidate",
      "session",
      ...(policy.cache === Cache.none ? [] : ["same value"]),
    ].map((scenario) => ({ ...policy, scenario })),
  ),
)("$name: each accepted answer prepares its resource arguments once ($scenario)", ({ cache, scenario }) =>
  Effect.gen(function* () {
    const current = yield* Ref.make("a")
    const identity = yield* SubscriptionRef.make("first")
    const reloaded = yield* Deferred.make<void>()
    const pending = yield* Deferred.make<void>()
    const encodings = yield* Ref.make(0)
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const id = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((x) => x),
        encode: SchemaGetter.transformEffect((x) =>
          Effect.gen(function* () {
            if (x === "b") {
              const count = yield* Ref.updateAndGet(encodings, (n) => n + 1)
              yield* Deferred.succeed(entered, undefined)
              if (count === 1) yield* Deferred.await(release)
            }
            return x
          }),
        ),
      }),
    )
    const label = Query.define("delivery/encode", {
      args: { id },
      success: Schema.String,
      fetch: ({ id }) => Effect.succeed(id),
    })
    const page = Page.define({
      path: "/",
      load: {
        success: Schema.String,
        error: Schema.String,
        run: () =>
          Effect.gen(function* () {
            const value = yield* Ref.get(current)
            if (value === "c") yield* Deferred.succeed(reloaded, undefined)
            if (value === "offline") return yield* Effect.fail("offline")
            if (value === "pending") {
              yield* Deferred.succeed(pending, undefined)
              return yield* Effect.never
            }
            return value
          }),
      },
      resources: ({ data }) => ({ label: Route.query(label, { id: data }) }),
      actions: ({ action }) => ({
        later: action({ run: () => Ref.set(current, scenario === "later failure" ? "offline" : "c") }),
        slow: action({ run: () => Ref.set(current, "pending") }),
        save: action({ run: () => Ref.set(current, "b") }),
      }),
      view,
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    const router = yield* Testing.router(App.define({ pages: [page] }), {
      services: Layer.merge(services, Session.fromRef(identity)),
    })
    yield* settle
    if (scenario === "replace") {
      yield* router.act(page, "slow", "/")
      yield* Deferred.await(pending)
    }
    yield* router.act(page, "save", "/")
    yield* Deferred.await(entered)
    yield* settle
    if (scenario === "invalidate") {
      const { screen } = yield* router.state
      if (screen._tag !== "Ready") return yield* Effect.die("expected an editor")
      yield* Ref.set(current, "offline")
      yield* store.expire([screen.key])
      yield* settle
    }
    if (scenario === "same value") {
      const { screen } = yield* router.state
      if (screen._tag !== "Ready") return yield* Effect.die("expected an editor")
      yield* store.set(Store.key(screen.key, Schema.String), "b")
      yield* settle
      expect((yield* router.state).screen).toMatchObject({ data: "b", resources: { label: { value: "b" } } })
    }
    if (scenario === "session") {
      yield* Ref.set(current, "c")
      yield* SubscriptionRef.set(identity, "second")
      yield* Deferred.await(reloaded)
      yield* settle
      expect((yield* router.state).screen).toMatchObject({ data: "c" })
    }
    if (scenario.startsWith("later")) {
      yield* router.act(page, "later", "/")
      yield* settle
    }
    yield* Deferred.succeed(release, undefined)
    yield* settle
    const expected =
      scenario === "later success" || scenario === "session" ? "c" : scenario === "invalidate" ? "a" : "b"
    expect((yield* router.state).screen).toMatchObject({ data: expected, resources: { label: { value: expected } } })
    expect(yield* Ref.get(encodings)).toBe(scenario === "same value" ? 2 : 1)
  }),
)

it.effect.each(policies.slice(1))(
  "$name: a direct delivery still updates a second router following the same key",
  ({ cache }) =>
    Effect.gen(function* () {
      const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
      const current = yield* Ref.make(1)
      const item = Query.define("delivery/shared", {
        success: Schema.Number,
        staleTime: "1 hour",
        fetch: () => Ref.get(current),
      })
      const label = Query.define("delivery/peer", {
        args: { id: Schema.Number },
        success: Schema.Number,
        fetch: ({ id }) => Effect.succeed(id),
      })
      const page = Page.define({
        path: "/",
        query: () => Route.query(item, {}),
        resources: ({ data }) => ({ label: Route.query(label, { id: data }) }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(current, 2) }) }),
        view,
      })
      const app = App.define({ pages: [page] })
      const first = yield* Testing.router(app, { services })
      const second = yield* Testing.router(app, { services })
      yield* settle
      yield* first.act(page, "save", "/")
      yield* settle
      for (const router of [first, second]) {
        expect((yield* router.state).screen).toMatchObject({ data: 2, resources: { label: { value: 2 } } })
      }
    }),
)

it.effect.each(policies.flatMap((policy) => [true, false].map((shared) => ({ ...policy, shared }))))(
  "$name: a layout resource can settle while the page reload is suspended (shared $shared)",
  ({ cache, shared }) =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>(),
        reloading = yield* Deferred.make<void>(),
        finish = yield* Deferred.make<void>()
      const saved = yield* Ref.make(false)
      const q = Query.define("shell", { success: Schema.Number, fetch: () => Effect.as(Deferred.await(gate), 1) })
      const page = Page.define({
        path: "/",
        resources: () => (shared ? { also: Route.query(q, {}) } : {}),
        load: () =>
          Effect.gen(function* () {
            if (yield* Ref.get(saved)) {
              yield* Deferred.succeed(reloading, undefined)
              yield* Deferred.await(finish)
            }
            return 1
          }),
        actions: ({ action }) => ({ save: action({ run: () => Ref.set(saved, true) }) }),
        view,
      })
      const layout = App.layout({
        path: "/",
        load: () => Effect.succeed(1),
        resources: () => ({ q: Route.query(q, {}) }),
        pages: [page],
        view: (_, ui) => ui.el("div", {}, ui.outlet()),
      })
      const router = yield* Testing.router(App.define({ pages: [layout] }), { services: Store.ports(cache) })
      yield* settle
      yield* router.act(page, "save", "/")
      yield* Deferred.await(reloading)
      yield* Deferred.succeed(gate, undefined)
      yield* settle
      expect((yield* router.state).screen).toMatchObject({
        layouts: [{ resources: { q: { _tag: "Ready", value: 1 } } }],
      })
      yield* Deferred.succeed(finish, undefined)
    }),
)

it.effect("a missing frame retries only the aliases waiting on that reservation", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const q = Query.define("photo", {
      success: Schema.Number,
      error: Schema.String,
      fetch: () =>
        Effect.flatMap(
          Ref.updateAndGet(calls, (n) => n + 1),
          (n) => (n === 1 ? Effect.succeed(1) : Effect.fail("offline")),
        ),
    })
    const key = yield* q.keyOfEffect({})
    const end = yield* Deferred.make<void>()
    const page = Route.define({
      id: "page",
      load: () => Effect.succeed(0),
      resources: () => ({
        client: Route.query(q, {}, { delivery: "client" }),
        auto: Route.query(q, {}),
        alias: Route.query(q, {}),
      }),
    })
    const router = yield* Router.make({
      routes: Route.tree([{ path: "/", route: page }]),
      hydrate: {
        render: "doc",
        identity: "",
        entries: [],
        pending: [{ key, query: q.definition.name }],
        late: Stream.drain(Stream.fromEffect(Deferred.await(end))),
      },
    })
    yield* router.firstScreen
    yield* settle
    expect(router.snapshot().screen).toMatchObject({ resources: { client: { value: 1 }, auto: { _tag: "Loading" } } })
    yield* Deferred.succeed(end, undefined)
    yield* settle
    expect(router.snapshot().screen).toMatchObject({
      resources: { client: { _tag: "Ready", value: 1 }, auto: { _tag: "Failed" }, alias: { _tag: "Failed" } },
    })
    expect(yield* Ref.get(calls)).toBe(2)
  }).pipe(
    Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://app.test/"), Store.ports(Cache.none))),
  ),
)

it.effect("one document entry survives a later declaration by the page", () =>
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const gate = yield* Deferred.make<void>(),
      release = yield* Deferred.make<void>()
    const q = Query.define("myItem", {
      success: Schema.Number,
      error: Schema.String,
      staleTime: "1 hour",
      fetch: () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(gate, undefined)
          if ((yield* Ref.updateAndGet(calls, (n) => n + 1)) > 1) return yield* Effect.fail("offline")
          return 1
        }),
    })
    const resources = () => ({ note: Route.query(q, {}) })
    const page = Page.define({
      path: "/",
      ssr: true,
      load: { success: Schema.Number, run: () => Effect.as(Deferred.await(release), 1) },
      resources,
      view,
    })
    const layout = App.layout({
      path: "/",
      ssr: true,
      load: { success: Schema.Number, run: () => Effect.succeed(0) },
      pages: [page],
      resources,
      view: (_, ui) => ui.el("div", {}, ui.outlet()),
    })
    const server = yield* Testing.server(App.define({ pages: [layout] }))
    const pending = yield* Effect.forkChild(server.fetch("/"))
    yield* Deferred.await(gate)
    yield* settle
    yield* Deferred.succeed(release, undefined)
    const response = yield* Fiber.join(pending)
    const body = yield* Effect.promise(() => response.text())
    expect(response.status).toBe(200)
    expect(body).toContain("myItem")
    expect(body).not.toContain("offline")
    expect(yield* Ref.get(calls)).toBe(1)
  }),
)

it.effect.each(policies.slice(1))("$name: direct delivery survives expiry during a shared preparation", ({ cache }) =>
  Effect.gen(function* () {
    const current = yield* Ref.make("a")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const encodings = yield* Ref.make(0)
    const id = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((x) => x),
        encode: SchemaGetter.transformEffect((x) =>
          Effect.gen(function* () {
            if (x === "b") {
              yield* Ref.update(encodings, (n) => n + 1)
              yield* Deferred.succeed(entered, undefined)
              yield* Deferred.await(release)
            }
            return x
          }),
        ),
      }),
    )
    const item = Query.define("delivery/short", {
      success: Schema.String,
      staleTime: "100 millis",
      whenStale: "wait",
      fetch: () => Ref.get(current),
    })
    const label = Query.define("delivery/label", {
      args: { id },
      success: Schema.String,
      fetch: ({ id }) => Effect.succeed(id),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(item, {}),
      resources: ({ data }) => ({ label: Route.query(label, { id: data }) }),
      actions: ({ action }) => ({ save: action({ run: () => Ref.set(current, "b") }) }),
      view,
    })
    const services = Layer.succeedContext(yield* Layer.build(Store.ports(cache)))
    const store = yield* Store.fromPorts.pipe(Effect.provide(services))
    const app = App.define({ pages: [page] })
    const router = yield* Testing.router(app, { services })
    const follower = yield* Testing.router(app, { services })
    yield* settle
    yield* router.act(page, "save", "/")
    yield* Deferred.await(entered)
    yield* TestClock.adjust("200 millis")
    expect(store.peek(yield* item.keyOfEffect({}))).toEqual(Option.none())
    yield* Deferred.succeed(release, undefined)
    yield* settle
    expect((yield* router.state).screen).toMatchObject({ data: "b", resources: { label: { value: "b" } } })
    expect((yield* follower.state).screen).toMatchObject({ data: "a", resources: { label: { value: "a" } } })
    expect(yield* Ref.get(encodings)).toBe(2)
  }),
)

it.effect("a reader rejecting a streamed error cannot replace a sibling's pending decode", () =>
  Effect.gen(function* () {
    const decoding = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const calls = yield* Ref.make<ReadonlyArray<string>>([])
    const error = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) =>
          Effect.andThen(Deferred.succeed(decoding, undefined), Effect.as(Deferred.await(release), value)),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    )
    const text = Query.define("mixed", {
      success: Schema.Number,
      error,
      fetch: () =>
        Effect.as(
          Ref.update(calls, (seen) => [...seen, "text"]),
          1,
        ),
    })
    const numbers = Query.define("mixed", {
      success: Schema.Number,
      error: Schema.Number,
      fetch: () =>
        Effect.as(
          Ref.update(calls, (seen) => [...seen, "numbers"]),
          2,
        ),
    })
    const page = Route.define({
      id: "home",
      load: () => Effect.succeed("ok"),
      resources: () => ({
        first: Route.query(text, {}),
        second: Route.query(numbers, {}),
        alias: Route.query(numbers, {}),
      }),
    })
    const pending = { key: yield* text.keyOfEffect({}), query: text.definition.name }
    const entry = {
      ...pending,
      result: { _tag: "Failure" as const, error: "offline" },
      lifetime: { freshFor: 60000, usableFor: null },
    }
    const router = yield* Router.make({
      routes: Route.tree([{ path: "/", route: page }]),
      hydrate: {
        identity: "",
        render: "test",
        pending: [pending],
        late: Stream.make({ render: "test", identity: "", entry }),
        entries: [],
      },
    })
    yield* router.firstScreen
    yield* Deferred.await(decoding)
    yield* settle
    yield* Deferred.succeed(release, undefined)
    yield* settle
    expect(router.snapshot().screen).toMatchObject({
      resources: {
        first: { _tag: "Failed", error: { _tag: "LoadFailed", error: "offline" } },
        second: { _tag: "Ready", value: 2 },
        alias: { _tag: "Ready", value: 2 },
      },
    })
    expect(yield* Ref.get(calls)).toEqual(["numbers"])
  }).pipe(Effect.provide(Layer.mergeAll(headless, Navigation.layerMemory("https://test/"), Store.ports(Cache.none)))),
)
