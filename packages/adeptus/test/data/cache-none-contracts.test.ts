// What a cache that keeps nothing still owes a read, an expiry and a refresh.
import { Deferred, Effect, Exit, Fiber, Layer, Option, PubSub, Schema } from "effect"
import type { Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

const storeLayer = Store.layer.pipe(Layer.provideMerge(testCache))
const platform = Layer.mergeAll(storeLayer, headless, Navigation.layerMemory("https://app.test/"))
const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | Layer.Success<typeof platform>>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(platform)))
// Lets the fibers that publish the refresh behind the screen run.
const settle = Effect.sleep("30 millis")

it("refuses incompatible contracts that would share one load", () =>
  run(
    Effect.gen(function* () {
      const shell = Route.define({
        id: "shell",
        key: () => "shared",
        dataSchema: Schema.Number,
        load: () => Effect.as(Effect.sleep("5 millis"), 42),
      })
      const page = Route.define({
        id: "page",
        key: () => "shared",
        dataSchema: Schema.String,
        load: () => Effect.as(Effect.sleep("5 millis"), "page"),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout: shell, index: page }]) })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
    }),
  ))

it("fails on the first incompatible answer of the fetcher itself", () =>
  run(
    Effect.gen(function* () {
      const samples = [-1, -1, 1]
      const calls: number[] = []
      const q = Query.define("qa/positive", {
        success: Schema.Number.check(Schema.isGreaterThan(0)),
        fetch: () =>
          Effect.sync(() => {
            const n = samples[calls.length] ?? 1
            calls.push(n)
            return n
          }),
      })
      const result = yield* Effect.exit(q.get({}))
      expect({ result: result._tag, calls }).toEqual({ result: "Failure", calls: [-1] })
    }),
  ))

it("counts a tag invalidated during the first load", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const entered = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      const server = { value: 0 }
      yield* store.retainWhile((key) => key === "k")
      const load = Effect.gen(function* () {
        const value = server.value
        yield* Deferred.succeed(entered, undefined)
        yield* Deferred.await(gate)
        return value
      })
      const reading = yield* Effect.forkChild(
        store.read(Store.DataKey.make("k"), { force: false, staleMillis: 10_000, tags: () => ["rows"], load }),
      )
      yield* Deferred.await(entered)
      server.value = 1
      yield* store.expire(["rows"])
      yield* Deferred.succeed(gate, undefined)
      expect((yield* Fiber.join(reading)).data).toBe(1)
    }),
  ))

it("invalidating the child refreshes the parent on screen", () =>
  run(
    Effect.gen(function* () {
      const server = { value: 1 }
      const leaf = Query.define("qa/leaf", { success: Schema.Number, fetch: () => Effect.sync(() => server.value) })
      const parent = Query.define("qa/parent", { success: Schema.Number, fetch: () => Effect.orDie(leaf.get({})) })
      const page = Route.define({ id: "page", query: () => Route.query(parent, {}) })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* router.firstScreen
      server.value = 2
      yield* leaf.invalidate({})
      yield* settle
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 2 })
    }),
  ))

const tagRefresh = Effect.gen(function* () {
  const calls = { page: 0, shell: 0, detail: 0 }
  const modes: RequestCache[] = []
  const detailsTag = Query.tag("details")
  const detail = Query.define("qa/detail", {
    success: Schema.Number,
    tags: () => [detailsTag],
    fetch: (_, { cache }) =>
      Effect.sync(() => {
        modes.push(cache)
        return ++calls.detail
      }),
  })
  const shell = Route.define({ id: "shell", key: () => "shell", load: () => Effect.sync(() => ++calls.shell) })
  const page = Route.define({
    id: "page",
    key: () => "page",
    load: () => Effect.sync(() => ++calls.page),
    resources: () => ({ detail: Route.query(detail, {}) }),
    actions: ({ action }) => ({ save: action({ run: () => Effect.void, invalidates: () => [detailsTag] }) }),
  })
  const router = yield* Router.make({ routes: Route.tree([{ path: "/", layout: shell, index: page }]) })
  yield* router.firstScreen
  yield* settle
  expect(calls).toEqual({ page: 1, shell: 1, detail: 1 })
  yield* router.act(page, "save", "/")
  yield* settle
  return { calls, modes }
})

it("forces the HTTP revalidation of the invalidated resource", async () => {
  const { modes } = await run(tagRefresh)
  expect(modes).toEqual(["default", "no-cache"])
})

it("forgets its tags when its last reader closes", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* Store.fromPorts
        const observe = store.retainWhile((key) => key === "item")
        yield* Effect.scoped(
          Effect.andThen(
            observe,
            store.read(Store.DataKey.make("item"), {
              load: Effect.succeed(1),
              tags: () => ["lista"],
              staleMillis: 0,
              force: false,
            }),
          ),
        )
        // Another screen starts to follow the same key, before it reads its value.
        yield* observe
        expect(yield* store.expire(["lista"])).toEqual([])
      }),
    ).pipe(Effect.provide(Store.none)),
  ))

it("a failed read no longer appears among the loads in flight", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* Store.fromPorts
        const { current } = yield* Cache.Cache
        const failed = yield* Effect.exit(
          store.read(Store.DataKey.make("fallida"), {
            load: Effect.fail("fin"),
            staleMillis: 0,
            force: false,
          }),
        )
        expect(Exit.isFailure(failed)).toBe(true)
        yield* store.expire(["fallida", "nueva"])
        // With both keys idle the coordinator answers the same.
        expect(current().joinable("fallida")).toBe(current().joinable("nueva"))
      }),
    ).pipe(Effect.provide(Store.none)),
  ))

it("preserves an invalidation while the producer outlives its last reader", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const source = { value: 0 }
      const read = store.read(Store.DataKey.make("quantity"), {
        force: false,
        staleMillis: 0,
        load: Effect.gen(function* () {
          const value = source.value
          yield* Deferred.succeed(entered, undefined)
          yield* Deferred.await(release)
          return value
        }),
      })
      const first = yield* Effect.forkChild(read)
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(first)
      source.value = 1
      yield* store.expire(["quantity"])
      const next = yield* Effect.forkChild(read)
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(next)).data).toBe(1)
    }),
  ))

it("checks the inputs of a parent's first in-flight load", () =>
  run(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const source = { value: 0 }
      const child = Query.define("live-child", { success: Schema.Number, fetch: () => Effect.sync(() => source.value) })
      const parent = Query.define("live-parent", {
        success: Schema.Number,
        fetch: () =>
          Effect.gen(function* () {
            const value = yield* Effect.orDie(child.get({}))
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            return value
          }),
      })
      const read = yield* Effect.forkChild(parent.get({}))
      yield* Deferred.await(entered)
      source.value = 1
      yield* child.invalidate({})
      yield* Deferred.succeed(release, undefined)
      expect(yield* Fiber.join(read)).toBe(1)
    }),
  ))

it("retains transitive dependency metadata for the visible root", () =>
  run(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const leaf = Query.define("leaf", { success: Schema.Number, fetch: () => Effect.succeed(1) })
      const middle = Query.define("middle", { success: Schema.Number, fetch: () => Effect.orDie(leaf.get({})) })
      const root = Query.define("root", { success: Schema.Number, fetch: () => Effect.orDie(middle.get({})) })
      const key = yield* root.keyOfEffect({})
      yield* store.retainWhile((visible) => visible === key)
      yield* Effect.scoped(
        Effect.andThen(
          store.retainWhile(() => true),
          root.get({}),
        ),
      )
      const events = yield* store.expirations
      yield* leaf.invalidate({})
      expect((yield* PubSub.take(events)).keys).toContain(key)
    }),
  ))

it("pins the metadata of a late commit to the session that began the load", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const cache = yield* Cache.Cache
      const previous = cache.current()
      const from = yield* previous.begin("item", () => true)
      yield* cache.rotate("next")
      yield* previous.commit(
        "item",
        {
          load: Effect.succeed(1),
          tags: () => ["previous"],
          staleMillis: 0,
          force: false,
        },
        { data: 1, from, retries: 0, reads: new Map(), said: Option.none() },
      )
      expect(yield* cache.expire(["previous"])).toEqual([])
    }).pipe(Effect.provide(Cache.none)),
  ))
