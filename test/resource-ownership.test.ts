import { Deferred, Effect, Fiber, Layer, Schema, SchemaGetter, Stream, Option } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

class Label extends Query.Service<Label>()("regression/label", {
  args: { id: Schema.String }, success: Schema.String, freshness: "http",
}) {}

it("publishes updates to the visible query when two pages share their data key and resource name", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const makePage = (id: string) => Route.define({
      id, key: () => "shared-data", load: () => Effect.succeed("initial"),
      resources: () => ({ label: Route.query(Label, { id }) }),
    })
    const a = makePage("a")
    const b = makePage("b")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/a", route: a }, { path: "/b", route: b }]) })
    const ready = (label: string) => Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) =>
      screen._tag === "Ready" && screen.resources.label._tag === "Ready" && screen.resources.label.value === label)))
    yield* ready("a")
    yield* router.navigate("/b")
    yield* ready("b")
    yield* router.store.set(Store.key<string>(Label.keyOf({ id: "a" })!), "late-a")
    // This write follows the late one in the same Store subscription.
    yield* router.store.set(Store.key<string>("shared-data"), "seen-after-a")
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) =>
      screen._tag === "Ready" && screen.data === "seen-after-a")))
    expect(router.snapshot().screen).toMatchObject({ routeId: "b", resources: { label: { _tag: "Ready", value: "b" } } })
    yield* router.store.set(Store.key<string>(Label.keyOf({ id: "b" })!), "updated-b")
    yield* ready("updated-b")
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(
    Navigation.layerMemory("https://app.test/a"), Store.layerMemory, Label.toLayer(({ id }) => Effect.succeed(id)),
  ))), Session.anonymous)))

it("draws no-store resources in their layout and page without writing either to cache or history", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const child = Route.define({
      id: "child", load: () => Effect.succeed("child"),
      resources: () => ({ label: Route.query(Label, { id: "page" }) }),
      persist: true,
    })
    const group = Route.define({
      id: "group", load: () => Effect.succeed("group"),
      resources: () => ({ label: Route.query(Label, { id: "layout" }) }),
      persist: true,
    })
    const memory = yield* Navigation.makeMemory("https://app.test/group/child")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/group", layout: group, children: [{ path: "child", route: child }] }]) }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" &&
      screen.resources.label?._tag === "Ready" && screen.layouts[0]?.resources.label?._tag === "Ready")))
    expect(router.snapshot().screen).toMatchObject({
      resources: { label: { value: "page" } }, layouts: [{ resources: { label: { value: "layout" } } }],
    })
    for (const id of ["layout", "page"]) expect(Option.getOrNull(router.store.peek(Label.keyOf({ id })!))).toBeNull()
    expect(memory.backend.currentState() ?? {}).not.toHaveProperty(["effect-router", "resources", "label"])
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Label.toLayer(({ id }, fetch) =>
    Effect.sync(() => { fetch.respond(new Headers({ "cache-control": "no-store" })); return id }))))), Session.anonymous)))

it("refreshes a layout query by tag after its page commits", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const armed = yield* Deferred.make<void>()
    let calls = 0
    const leaf = Route.define({ id: "leaf", load: () => Effect.void })
    const parent = Route.define({
      id: "area", load: () => Effect.void,
      resources: () => ({ label: Route.query(Label, { id: "layout" }) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/area", layout: parent, children: [{ path: "leaf", route: leaf }] }]) }).pipe(Effect.provide(yield* Layer.build(Label.toLayer(() => Effect.gen(function*() {
      calls++
      if (calls === 2) {
        yield* Deferred.succeed(armed, undefined)
        yield* Deferred.await(gate)
      }
      return "value-" + calls
    })))))
    const shown = (label: string) => Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => {
      const layout = screen._tag === "Ready" && screen.layouts[0]
      const resource = layout && layout.routeId === "area" && layout.resources.label
      return resource && resource._tag === "Ready" && resource.value === label ? true : false
    })))
    yield* shown("value-1")
    yield* Label.invalidate()
    yield* Deferred.await(armed)
    yield* Deferred.succeed(gate, undefined)
    yield* shown("value-2")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/area/leaf")))), Session.anonymous)))

it("expires a resource at its HTTP max-age minus Age under must-revalidate", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const page = Route.define({ id: "cached", load: () => Effect.void,
      resources: () => ({ label: Route.query(Label, { id: "timed" }) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" &&
      screen.resources.label._tag === "Ready")))
    const key = Label.keyOf({ id: "timed" })!
    expect(yield* router.store.lifetime(key)).toEqual(Option.some({ freshFor: 2000, usableFor: 2000 }))
    yield* TestClock.adjust("2 seconds")
    expect(Option.getOrNull(router.store.peek(key))).toBeNull()
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, Navigation.layerMemory("https://app.test/"),
    Label.toLayer((_, fetch) => Effect.sync(() => {
      fetch.respond(new Headers({ "cache-control": "max-age=5, must-revalidate", age: "3" }))
      return "timed"
    })))), Effect.provide(TestClock.layer())), Session.anonymous)))

it("rebinds a resource when Store.set changes its arguments on the same screen", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const first = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const route = Route.define({
      id: "changing", key: () => "selection", load: () => Effect.succeed("a"),
      resources: ({ data }) => ({ label: Route.query(Label, { id: data }) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) }).pipe(Effect.provide(yield* Layer.build(Label.toLayer(({ id }) =>
      id === "a" ? Effect.andThen(Deferred.succeed(first, undefined), Effect.as(Deferred.await(release), id)) : Effect.succeed(id)))))
    yield* Deferred.await(first)
    // Changed before the screen commits (its resource starts with the data): the
    // committed screen draws the store's value all the same.
    yield* router.store.set(Store.key<string>("selection"), "b")
    const visible = (value: string) => Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) =>
      screen._tag === "Ready" && screen.resources.label?._tag === "Ready" && screen.resources.label.value === value)))
    yield* visible("b")
    yield* Deferred.succeed(release, undefined)
    yield* router.store.set(Store.key<string>(Label.keyOf({ id: "a" })!), "wrong")
    yield* router.store.set(Store.key<string>(Label.keyOf({ id: "b" })!), "right")
    yield* visible("right")
    expect(router.snapshot().screen).toMatchObject({ data: "b", resources: { label: { value: "right" } } })
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/")))), Session.anonymous)))

it("publishes new data together with its conditional resource bindings for the layout and the page", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const resolve = yield* Deferred.make<void>()
    const label = (id: string) => Route.query(Label, { id })
    const changing = (id: string) => Route.define({ id, key: () => "selected", load: () => Effect.succeed("complete"),
      resources: ({ data }): Record<string, ReturnType<typeof label>> => data === "complete" ? {} : { label: label(data) },
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout: changing("shell"), children: [{ path: "leaf", route: changing("leaf") }] }]) })
      .pipe(Effect.provide(yield* Layer.build(Label.toLayer(({ id }) => Effect.as(Deferred.await(resolve), id)))))
    const invalid: unknown[] = []
    const unwatch = router.subscribe(({ screen }) => {
      if (screen._tag !== "Ready") return
      for (const part of [screen, ...screen.layouts]) {
        if ((part.data !== "complete") !== Object.hasOwn(part.resources, "label")) invalid.push([part.data, part.resources])
      }
    })
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready")))
    yield* router.store.set(Store.key<string>("selected"), "stream")
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" &&
      screen.resources.label?._tag === "Loading" && screen.layouts[0]?.resources.label?._tag === "Loading")))
    yield* router.store.set(Store.key<string>("selected"), "complete")
    yield* Deferred.succeed(resolve, undefined)
    yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "complete" &&
      !Object.hasOwn(screen.resources, "label") && !Object.hasOwn(screen.layouts[0]!.resources, "label"))))
    unwatch()
    expect(invalid).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/leaf")))), Session.anonymous)))

it("a newer write can publish its own bindings while an older resource key is still encoding", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const started = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
    const release = yield* Deferred.make<void>()
    const id = Schema.String.pipe(Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform(id => id),
      encode: SchemaGetter.transformEffect(id => id === "slow"
        ? Effect.gen(function*() {
          yield* Deferred.succeed(started, yield* Effect.fiber)
          yield* Deferred.await(release)
          return id
        }) : Effect.succeed(id)),
    }))
    class SlowKey extends Query.Service<SlowKey>()("regression/slow-key", { args: { id }, success: Schema.String }) {}
    const route = Route.define({ id: "document", key: () => "document", load: () => Effect.succeed("first"),
      resources: ({ data }) => ({ detail: Route.query(SlowKey, { id: data }) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) })
      .pipe(Effect.provide(yield* Layer.build(SlowKey.toLayer(({ id }) => Effect.succeed(id)))))
    const ready = (value: string) => Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" &&
      screen.data === value && screen.resources.detail._tag === "Ready" && screen.resources.detail.value === value))
    yield* ready("first")
    yield* router.store.set(Store.key<string>("document"), "slow")
    const encoder = yield* Deferred.await(started)
    expect(router.snapshot().screen).toMatchObject({ data: "first", resources: { detail: { value: "first" } } })
    yield* router.store.set(Store.key<string>("document"), "last")
    yield* ready("last")
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.await(encoder)
    expect(router.snapshot().screen).toMatchObject({ data: "last", resources: { detail: { value: "last" } } })
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/")))), Session.anonymous)))

it("a no-store refresh delivers data and its resources to both levels reading the same query", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    class Copy extends Query.Service<Copy>()("regression/copy", { success: Schema.String, freshness: "http" }) {}
    let value = "public"
    const label = () => Route.query(Label, { id: "extra" })
    const part = (id: string) => Route.define({ id, load: () => Route.query(Copy, {}),
      resources: ({ data }): Record<string, ReturnType<typeof label>> => data === "private" ? { label: label() } : {},
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout: part("group"), children: [{ path: "leaf", route: part("leaf") }] }]) })
      .pipe(Effect.provide(yield* Layer.build(Layer.merge(Label.toLayer(({ id }) => Effect.succeed(id)), Copy.toLayer((_, { respond }) => {
        respond(new Headers({ "cache-control": value === "public" ? "max-age=60" : "no-store" }))
        return Effect.succeed(value)
      })))))
    yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "public"))
    value = "private"
    yield* router.store.expire([Copy.keyOf({})!])
    yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "private" &&
      screen.resources.label?._tag === "Ready" && screen.layouts[0]?.data === "private" && screen.layouts[0]?.resources.label?._tag === "Ready"))
    expect(Option.isNone(router.store.peek(Copy.keyOf({})!))).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/leaf")))), Session.anonymous)))

it("a failing renderer cannot strand the resource it was just told is loading", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const label = (id: string) => Route.query(Label, { id })
    const route = Route.define({ id: "document", key: () => "document", load: () => Effect.succeed("first"),
      resources: ({ data }): Record<string, ReturnType<typeof label>> => data === "first" ? {} : { label: label(data) },
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) })
      .pipe(Effect.provide(yield* Layer.build(Label.toLayer(({ id }) => Effect.succeed(id)))))
    yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready"))
    let failed = false
    const unwatch = router.subscribe(({ screen }) => {
      if (!failed && screen._tag === "Ready" && screen.resources.label?._tag === "Loading") {
        failed = true
        throw new Error("broken loading component")
      }
    }, { render: true })
    yield* router.store.set(Store.key<string>("document"), "changed")
    yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" &&
      screen.resources.label?._tag === "Ready" && screen.resources.label.value === "changed"))
    unwatch()
    expect(failed).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/")))), Session.anonymous)))

it("a late no-store binding plan cannot replace a newer response while its own plan is encoding", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const gate = () => Effect.all({ started: Deferred.make<Fiber.Fiber<unknown, unknown>>(), release: Deferred.make<void>() })
    const older = yield* gate(), newer = yield* gate()
    const id = Schema.String.pipe(Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform(id => id),
      encode: SchemaGetter.transformEffect(id => Effect.gen(function*() {
        const waiting = id === "older" ? older : id === "newer" ? newer : undefined
        if (waiting) {
          yield* Deferred.succeed(waiting.started, yield* Effect.fiber)
          yield* Deferred.await(waiting.release)
        }
        return id
      })),
    }))
    class Copy extends Query.Service<Copy>()("regression/private-copy", { success: Schema.String, freshness: "http" }) {}
    class Detail extends Query.Service<Detail>()("regression/private-detail", { args: { id }, success: Schema.String }) {}
    let version = "first"
    const route = Route.define({ id: "leaf", load: () => Route.query(Copy, {}),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      resources: ({ data }) => ({ detail: Route.query(Detail, { id: data }) }),
    })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(Effect.provide(yield* Layer.build(
      Layer.merge(Detail.toLayer(({ id }) => Effect.succeed(id)), Copy.toLayer((_, { respond }) => {
        respond(new Headers({ "cache-control": "no-store" }))
        return Effect.succeed(version)
      })))),
    )
    const ready = (value: string) => Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" &&
      screen.data === value && screen.resources.detail._tag === "Ready" && screen.resources.detail.value === value))
    yield* ready("first")
    version = "older"
    yield* router.act(route, "save", "/")
    const firstPlan = yield* Deferred.await(older.started)
    version = "newer"
    yield* router.act(route, "save", "/")
    yield* Deferred.await(newer.started)
    yield* Deferred.succeed(older.release, undefined)
    yield* Fiber.await(firstPlan)
    expect(router.snapshot().screen).toMatchObject({ data: "first" })
    yield* Deferred.succeed(newer.release, undefined)
    yield* ready("newer")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Navigation.layerMemory("https://app.test/")))), Session.anonymous)))
