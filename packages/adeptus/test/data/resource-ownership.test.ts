import { Deferred, Effect, Fiber, Layer, Schema, SchemaGetter, Stream, Option, Result } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { lifetimeOf } from "../support/lifetime"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Label extends Query.Service<Label>()("regression/label", {
  args: { id: Schema.String },
  success: Schema.String,
  freshness: "http",
}) {}

it("publishes one Ready per shared binding even if its store and loader both deliver it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>()
      let value = "first"
      let reads = 0
      const note = Query.define("regression/deliver-once", {
        success: Schema.String,
        staleTime: "1 minute",
        fetch: () =>
          Effect.andThen(
            Deferred.await(gate),
            Effect.sync(() => {
              reads++
              return value
            }),
          ),
      })
      const page = Route.define({
        id: "page",
        load: () => Effect.void,
        resources: () => ({ one: Route.query(note, {}), two: Route.query(note, {}) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      const observed = { one: new Set<object>(), two: new Set<object>() }
      const stop = router.subscribe(({ screen }) => {
        if (screen._tag !== "Ready") return
        for (const key of ["one", "two"] as const) {
          const state = screen.resources[key]
          if (state._tag === "Ready") observed[key].add(state)
        }
      })
      yield* Deferred.succeed(gate, undefined)
      yield* TestClock.adjust("1 millis")
      expect(reads).toBe(1)
      expect([observed.one.size, observed.two.size]).toEqual([1, 1])
      value = "second"
      yield* router.retryResource(note.keyOf({})!)
      yield* TestClock.adjust("1 millis")
      stop()
      expect(reads).toBe(2)
      expect([observed.one.size, observed.two.size]).toEqual([2, 2])
      expect(router.snapshot().screen).toMatchObject({ resources: { one: { value }, two: { value } } })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://test/"), layerMemory, headless)),
      Effect.provide(TestClock.layer()),
    ),
  ))

it("delivers a shared early failure under each route's id and declared error schema", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let calls = 0
      const name = "resource/shared-failure"
      const original = Query.define(name, {
        success: Schema.String,
        error: Schema.String,
        fetch: () =>
          Effect.gen(function* () {
            calls++
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            return yield* Effect.fail("denied")
          }),
      })
      const incompatible = Query.define(name, {
        success: Schema.String,
        error: Schema.Number,
        fetch: () =>
          Effect.sync(() => {
            calls++
            return "unexpected"
          }),
      })
      const layout = Route.define({
        id: "layout",
        load: () => Effect.void,
        resources: () => ({ original: Route.query(original, {}) }),
      })
      const page = Route.define({
        id: "page",
        load: () => Deferred.await(entered),
        resources: () => ({ compatible: Route.query(original, {}), incompatible: Route.query(incompatible, {}) }),
      })
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", layout, children: [{ path: "page", route: page }] }]),
      })
      yield* router.firstScreen
      yield* Deferred.succeed(release, undefined)
      yield* Stream.runHead(
        Stream.filter(
          router.changes,
          ({ screen }) =>
            screen._tag === "Ready" &&
            screen.routeId === page.id &&
            screen.resources.compatible._tag === "Failed" &&
            screen.resources.incompatible._tag === "Failed" &&
            screen.layouts[0]?.resources.original._tag === "Failed",
        ),
      )
      const screen = router.snapshot().screen
      expect(screen).toMatchObject({
        layouts: [{ resources: { original: { error: { _tag: "LoadFailed", routeId: "layout", error: "denied" } } } }],
        resources: {
          compatible: { error: { _tag: "LoadFailed", routeId: "page", error: "denied" } },
          incompatible: { error: { _tag: "LoadDefect", routeId: "page" } },
        },
      })
      if (screen._tag !== "Ready" || screen.routeId !== page.id || screen.resources.compatible._tag !== "Failed") {
        throw new Error("Expected the mounted resource failure")
      }
      const failure = screen.resources.compatible
      expect(Reflect.set(failure, "_tag", "Ready")).toBe(false)
      expect(Reflect.set(failure.error, "routeId", "layout")).toBe(false)
      expect(calls).toBe(1)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://test/page"), layerMemory, headless)),
    ),
  ))

it("rebinds a resource when its error schema changes under the same cache key", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const name = "resource/changing-error"
      const text = Query.define(name, {
        success: Schema.String,
        error: Schema.String,
        fetch: () => Effect.fail("first"),
      })
      const number = Query.define(name, { success: Schema.String, error: Schema.Number, fetch: () => Effect.fail(42) })
      const page = Route.define({
        id: "page",
        dataSchema: Schema.Boolean,
        key: () => "resource-version",
        load: () => Effect.succeed(false),
        resources: ({ data }) => ({ value: data ? Route.query(number, {}) : Route.query(text, {}) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      const errorShown = (value: string | number) =>
        Stream.runHead(
          Stream.filter(router.changes, ({ screen }) => {
            if (screen._tag !== "Ready" || screen.resources.value._tag !== "Failed") return false
            const { error } = screen.resources.value
            return error._tag === "LoadFailed" && error.error === value
          }),
        )
      yield* errorShown("first")
      yield* router.store.set(Store.key("resource-version", Schema.Boolean), true)
      yield* errorShown(42)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://test/"), layerMemory, headless)),
    ),
  ))

it("publishes updates to the visible query when two pages share their data key and resource name", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const makePage = (id: string) =>
          Route.define({
            id,
            dataSchema: Schema.String,
            key: () => "shared-data",
            load: () => Effect.succeed("initial"),
            resources: () => ({ label: Route.query(Label, { id }) }),
          })
        const a = makePage("a")
        const b = makePage("b")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/a", route: a },
            { path: "/b", route: b },
          ]),
        })
        const ready = (label: string) =>
          Stream.runHead(
            router.changes.pipe(
              Stream.filter(
                ({ screen }) =>
                  screen._tag === "Ready" &&
                  screen.resources.label._tag === "Ready" &&
                  screen.resources.label.value === label,
              ),
            ),
          )
        yield* ready("a")
        yield* router.navigate("/b")
        yield* ready("b")
        yield* router.store.set(Store.key(Label.keyOf({ id: "a" })!, Schema.String), "late-a")
        // This write follows the late one in the same Store subscription.
        yield* router.store.set(Store.key("shared-data", Schema.String), "seen-after-a")
        yield* Stream.runHead(
          router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "seen-after-a")),
        )
        expect(router.snapshot().screen).toMatchObject({
          routeId: "b",
          resources: { label: { _tag: "Ready", value: "b" } },
        })
        yield* router.store.set(Store.key(Label.keyOf({ id: "b" })!, Schema.String), "updated-b")
        yield* ready("updated-b")
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            Navigation.layerMemory("https://app.test/a"),
            layerMemory,
            Label.toLayer(({ id }) => Effect.succeed(id)),
          ),
        ),
      ),
      headless,
    ),
  ))

it("draws no-store resources in their layout and page without writing either to cache or history", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const child = Route.define({
          id: "child",
          load: () => Effect.succeed("child"),
          resources: () => ({ label: Route.query(Label, { id: "page" }) }),
          persist: true,
        })
        const group = Route.define({
          id: "group",
          load: () => Effect.succeed("group"),
          resources: () => ({ label: Route.query(Label, { id: "layout" }) }),
          persist: true,
        })
        const memory = yield* Navigation.makeMemory("https://app.test/group/child")
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/group", layout: group, children: [{ path: "child", route: child }] }]),
        }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
        yield* Stream.runHead(
          router.changes.pipe(
            Stream.filter(
              ({ screen }) =>
                screen._tag === "Ready" &&
                screen.resources.label?._tag === "Ready" &&
                screen.layouts[0]?.resources.label?._tag === "Ready",
            ),
          ),
        )
        expect(router.snapshot().screen).toMatchObject({
          resources: { label: { value: "page" } },
          layouts: [{ resources: { label: { value: "layout" } } }],
        })
        for (const id of ["layout", "page"])
          expect(Option.getOrNull(router.store.peek(Label.keyOf({ id })!))).toBeNull()
        expect(memory.backend.currentState() ?? {}).not.toHaveProperty(["adeptus", "resources", "label"])
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            layerMemory,
            Label.toLayer(({ id }, fetch) =>
              Effect.sync(() => {
                fetch.respond(new Headers({ "cache-control": "no-store" }))
                return id
              }),
            ),
          ),
        ),
      ),
      headless,
    ),
  ))

it("refreshes a layout query by tag after its page commits", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const armed = yield* Deferred.make<void>()
        let calls = 0
        const leaf = Route.define({ id: "leaf", load: () => Effect.void })
        const parent = Route.define({
          id: "area",
          load: () => Effect.void,
          resources: () => ({ label: Route.query(Label, { id: "layout" }) }),
        })
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/area", layout: parent, children: [{ path: "leaf", route: leaf }] }]),
        }).pipe(
          Effect.provide(
            yield* Layer.build(
              Label.toLayer(() =>
                Effect.gen(function* () {
                  calls++
                  if (calls === 2) {
                    yield* Deferred.succeed(armed, undefined)
                    yield* Deferred.await(gate)
                  }
                  return "value-" + calls
                }),
              ),
            ),
          ),
        )
        const shown = (label: string) =>
          Stream.runHead(
            router.changes.pipe(
              Stream.filter(({ screen }) => {
                const layout = screen._tag === "Ready" && screen.layouts[0]
                const resource = layout && layout.routeId === "area" && layout.resources.label
                return resource && resource._tag === "Ready" && resource.value === label ? true : false
              }),
            ),
          )
        yield* shown("value-1")
        yield* Label.invalidateAll
        yield* Deferred.await(armed)
        yield* Deferred.succeed(gate, undefined)
        yield* shown("value-2")
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/area/leaf"))),
      ),
      headless,
    ),
  ))

it("expires a resource at its HTTP max-age minus Age under must-revalidate", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const page = Route.define({
          id: "cached",
          load: () => Effect.void,
          resources: () => ({ label: Route.query(Label, { id: "timed" }) }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
        yield* Stream.runHead(
          router.changes.pipe(
            Stream.filter(({ screen }) => screen._tag === "Ready" && screen.resources.label._tag === "Ready"),
          ),
        )
        const key = Label.keyOf({ id: "timed" })!
        expect(yield* lifetimeOf(router.store, key)).toEqual(Option.some({ freshFor: 2000, usableFor: 2000 }))
        yield* TestClock.adjust("2 seconds")
        expect(Option.getOrNull(router.store.peek(key))).toBeNull()
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(
            layerMemory,
            Navigation.layerMemory("https://app.test/"),
            Label.toLayer((_, fetch) =>
              Effect.sync(() => {
                fetch.respond(new Headers({ "cache-control": "max-age=5, must-revalidate", age: "3" }))
                return "timed"
              }),
            ),
          ),
        ),
        Effect.provide(TestClock.layer()),
      ),
      headless,
    ),
  ))

it("rebinds a resource when Store.set changes its arguments on the same screen", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const first = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const route = Route.define({
          id: "changing",
          dataSchema: Schema.String,
          key: () => "selection",
          load: () => Effect.succeed("a"),
          resources: ({ data }) => ({ label: Route.query(Label, { id: data }) }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: route }]) }).pipe(
          Effect.provide(
            yield* Layer.build(
              Label.toLayer(({ id }) =>
                id === "a"
                  ? Effect.andThen(Deferred.succeed(first, undefined), Effect.as(Deferred.await(release), id))
                  : Effect.succeed(id),
              ),
            ),
          ),
        )
        yield* Deferred.await(first)
        // Changed before the screen commits (its resource starts with the data): the
        // committed screen draws the store's value all the same.
        yield* router.store.set(Store.key("selection", Schema.String), "b")
        const visible = (value: string) =>
          Stream.runHead(
            router.changes.pipe(
              Stream.filter(
                ({ screen }) =>
                  screen._tag === "Ready" &&
                  screen.resources.label?._tag === "Ready" &&
                  screen.resources.label.value === value,
              ),
            ),
          )
        yield* visible("b")
        yield* Deferred.succeed(release, undefined)
        yield* router.store.set(Store.key(Label.keyOf({ id: "a" })!, Schema.String), "wrong")
        yield* router.store.set(Store.key(Label.keyOf({ id: "b" })!, Schema.String), "right")
        yield* visible("right")
        expect(router.snapshot().screen).toMatchObject({ data: "b", resources: { label: { value: "right" } } })
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/")))),
      headless,
    ),
  ))

it("publishes new data together with its conditional resource bindings for the layout and the page", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const resolve = yield* Deferred.make<void>()
        const label = (id: string) => Route.query(Label, { id })
        const changing = (id: string) =>
          Route.define({
            id,
            dataSchema: Schema.String,
            key: () => "selected",
            load: () => Effect.succeed("complete"),
            resources: ({ data }): Record<string, ReturnType<typeof label>> =>
              data === "complete" ? {} : { label: label(data) },
          })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", layout: changing("shell"), children: [{ path: "leaf", route: changing("leaf") }] },
          ]),
        }).pipe(Effect.provide(yield* Layer.build(Label.toLayer(({ id }) => Effect.as(Deferred.await(resolve), id)))))
        const invalid: unknown[] = []
        const unwatch = router.subscribe(({ screen }) => {
          if (screen._tag !== "Ready") return
          for (const part of [screen, ...screen.layouts]) {
            if ((part.data !== "complete") !== Object.hasOwn(part.resources, "label"))
              invalid.push([part.data, part.resources])
          }
        })
        yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready")))
        yield* router.store.set(Store.key("selected", Schema.String), "stream")
        yield* Stream.runHead(
          router.changes.pipe(
            Stream.filter(
              ({ screen }) =>
                screen._tag === "Ready" &&
                screen.resources.label?._tag === "Loading" &&
                screen.layouts[0]?.resources.label?._tag === "Loading",
            ),
          ),
        )
        yield* router.store.set(Store.key("selected", Schema.String), "complete")
        yield* Deferred.succeed(resolve, undefined)
        yield* Stream.runHead(
          router.changes.pipe(
            Stream.filter(
              ({ screen }) =>
                screen._tag === "Ready" &&
                screen.data === "complete" &&
                !Object.hasOwn(screen.resources, "label") &&
                !Object.hasOwn(screen.layouts[0]!.resources, "label"),
            ),
          ),
        )
        unwatch()
        expect(invalid).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/leaf")))),
      headless,
    ),
  ))

it("a newer write can publish its own bindings while an older resource key is still encoding", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const started = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
        const release = yield* Deferred.make<void>()
        const id = Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((id) => id),
            encode: SchemaGetter.transformEffect((id) =>
              id === "slow"
                ? Effect.gen(function* () {
                    yield* Deferred.succeed(started, yield* Effect.fiber)
                    yield* Deferred.await(release)
                    return id
                  })
                : Effect.succeed(id),
            ),
          }),
        )
        class SlowKey extends Query.Service<SlowKey>()("regression/slow-key", {
          args: { id },
          success: Schema.String,
        }) {}
        const route = Route.define({
          id: "document",
          dataSchema: Schema.String,
          key: () => "document",
          load: () => Effect.succeed("first"),
          resources: ({ data }) => ({ detail: Route.query(SlowKey, { id: data }) }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
          Effect.provide(yield* Layer.build(SlowKey.toLayer(({ id }) => Effect.succeed(id)))),
        )
        const ready = (value: string) =>
          Stream.runHead(
            Stream.filter(
              router.changes,
              ({ screen }) =>
                screen._tag === "Ready" &&
                screen.data === value &&
                screen.resources.detail._tag === "Ready" &&
                screen.resources.detail.value === value,
            ),
          )
        yield* ready("first")
        yield* router.store.set(Store.key("document", Schema.String), "slow")
        const encoder = yield* Deferred.await(started)
        expect(router.snapshot().screen).toMatchObject({ data: "first", resources: { detail: { value: "first" } } })
        yield* router.store.set(Store.key("document", Schema.String), "last")
        yield* ready("last")
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.await(encoder)
        expect(router.snapshot().screen).toMatchObject({ data: "last", resources: { detail: { value: "last" } } })
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/")))),
      headless,
    ),
  ))

it("a no-store refresh delivers data and its resources to both levels reading the same query", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        class Copy extends Query.Service<Copy>()("regression/copy", { success: Schema.String, freshness: "http" }) {}
        let value = "public"
        const label = () => Route.query(Label, { id: "extra" })
        const part = (id: string) =>
          Route.define({
            id,
            query: () => Route.query(Copy, {}),
            resources: ({ data }): Record<string, ReturnType<typeof label>> =>
              data === "private" ? { label: label() } : {},
          })
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/", layout: part("group"), children: [{ path: "leaf", route: part("leaf") }] }]),
        }).pipe(
          Effect.provide(
            yield* Layer.build(
              Layer.merge(
                Label.toLayer(({ id }) => Effect.succeed(id)),
                Copy.toLayer((_, { respond }) => {
                  respond(new Headers({ "cache-control": value === "public" ? "max-age=60" : "no-store" }))
                  return Effect.succeed(value)
                }),
              ),
            ),
          ),
        )
        yield* Stream.runHead(
          Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready" && screen.data === "public"),
        )
        value = "private"
        yield* router.store.expire([Copy.keyOf({})!])
        yield* Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) =>
              screen._tag === "Ready" &&
              screen.data === "private" &&
              screen.resources.label?._tag === "Ready" &&
              screen.layouts[0]?.data === "private" &&
              screen.layouts[0]?.resources.label?._tag === "Ready",
          ),
        )
        expect(Option.isNone(router.store.peek(Copy.keyOf({})!))).toBe(true)
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/leaf")))),
      headless,
    ),
  ))

it("a delayed no-store layout binding cannot roll its page back after a newer shared response", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>()
      const release = yield* Deferred.make<void>()
      const id = Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value) => value),
          encode: SchemaGetter.transformEffect(
            Effect.fnUntraced(function* (value) {
              if (value === "older") {
                yield* Deferred.succeed(started, yield* Effect.fiber)
                yield* Deferred.await(release)
              }
              return value
            }),
          ),
        }),
      )
      let version = "first"
      const copy = Query.define("regression/shared-copy", {
        success: Schema.String,
        freshness: "http",
        fetch: (_, { respond }) =>
          Effect.sync(() => {
            respond(new Headers({ "cache-control": "no-store" }))
            return version
          }),
      })
      const detail = Query.define("regression/shared-detail", {
        args: { id },
        success: Schema.String,
        fetch: ({ id }) => Effect.succeed(id),
      })
      const query = () => Route.query(copy, {})
      const resources = ({ data }: { readonly data: string }) => ({ detail: Route.query(detail, { id: data }) })
      const layout = Route.define({ id: "group", query, resources })
      const page = Route.define({
        id: "leaf",
        query,
        resources,
        actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout, index: page }]) })
      const ready = (value: string) =>
        Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) =>
              screen._tag === "Ready" &&
              [screen, ...screen.layouts].every(
                (part) =>
                  part.data === value &&
                  part.resources.detail._tag === "Ready" &&
                  part.resources.detail.value === value,
              ),
          ),
        )
      yield* ready("first")
      version = "older"
      yield* router.act(page, "save", "/")
      const plan = yield* Deferred.await(started)
      version = "newer"
      yield* router.act(page, "save", "/")
      yield* ready("newer")
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.await(plan)
      const expected = { data: "newer", resources: { detail: { _tag: "Ready", value: "newer" } } }
      expect(router.snapshot().screen).toMatchObject({ ...expected, layouts: [expected] })
      expect(Option.isNone(router.store.peek(copy.keyOf({})!))).toBe(true)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(Navigation.layerMemory("https://test/"), layerMemory, headless)),
    ),
  ))

it("a failing renderer cannot strand the resource it was just told is loading", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const label = (id: string) => Route.query(Label, { id })
        const route = Route.define({
          id: "document",
          dataSchema: Schema.String,
          key: () => "document",
          load: () => Effect.succeed("first"),
          resources: ({ data }): Record<string, ReturnType<typeof label>> =>
            data === "first" ? {} : { label: label(data) },
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
          Effect.provide(yield* Layer.build(Label.toLayer(({ id }) => Effect.succeed(id)))),
        )
        yield* Stream.runHead(Stream.filter(router.changes, ({ screen }) => screen._tag === "Ready"))
        let failed = false
        const unwatch = router.subscribeRenderer(({ screen }) => {
          if (!failed && screen._tag === "Ready" && screen.resources.label?._tag === "Loading") {
            failed = true
            return Result.fail(new Error("broken loading component"))
          }
          return Result.succeed(undefined)
        })
        yield* router.store.set(Store.key("document", Schema.String), "changed")
        yield* Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) =>
              screen._tag === "Ready" &&
              screen.resources.label?._tag === "Ready" &&
              screen.resources.label.value === "changed",
          ),
        )
        unwatch()
        expect(failed).toBe(true)
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/")))),
      headless,
    ),
  ))

it("a late no-store binding plan cannot replace a newer response while its own plan is encoding", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const gate = () =>
          Effect.all({ started: Deferred.make<Fiber.Fiber<unknown, unknown>>(), release: Deferred.make<void>() })
        const older = yield* gate(),
          newer = yield* gate()
        const id = Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transform((id) => id),
            encode: SchemaGetter.transformEffect((id) =>
              Effect.gen(function* () {
                const waiting = id === "older" ? older : id === "newer" ? newer : undefined
                if (waiting) {
                  yield* Deferred.succeed(waiting.started, yield* Effect.fiber)
                  yield* Deferred.await(waiting.release)
                }
                return id
              }),
            ),
          }),
        )
        class Copy extends Query.Service<Copy>()("regression/private-copy", {
          success: Schema.String,
          freshness: "http",
        }) {}
        class Detail extends Query.Service<Detail>()("regression/private-detail", {
          args: { id },
          success: Schema.String,
        }) {}
        let version = "first"
        const route = Route.define({
          id: "leaf",
          query: () => Route.query(Copy, {}),
          actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
          resources: ({ data }) => ({ detail: Route.query(Detail, { id: data }) }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route }]) }).pipe(
          Effect.provide(
            yield* Layer.build(
              Layer.merge(
                Detail.toLayer(({ id }) => Effect.succeed(id)),
                Copy.toLayer((_, { respond }) => {
                  respond(new Headers({ "cache-control": "no-store" }))
                  return Effect.succeed(version)
                }),
              ),
            ),
          ),
        )
        const ready = (value: string) =>
          Stream.runHead(
            Stream.filter(
              router.changes,
              ({ screen }) =>
                screen._tag === "Ready" &&
                screen.data === value &&
                screen.resources.detail._tag === "Ready" &&
                screen.resources.detail.value === value,
            ),
          )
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
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/")))),
      headless,
    ),
  ))
