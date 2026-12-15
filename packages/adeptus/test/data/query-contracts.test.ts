import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { QueryContractMismatch, read as readQuery } from "../../src/core/query/Read"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as Cache from "../../src/core/cache/Cache"
import * as Loads from "../../src/core/loads/Loads"
import { sessions } from "../support/caches"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Database extends Context.Service<Database, { readonly value: number }>()("test/query-contracts/Database") {}

const options: Query.Fetch = { signal: new AbortController().signal, cache: "default", respond: () => {} }

it("preserves the argument, error and service types at each query entry point", async () => {
  const scopedTag = Query.tag("scoped", { name: Schema.String })
  const entry = Query.define("test/contracts/scoped", {
    args: { name: Schema.String },
    success: Schema.Number,
    tags: ({ name }) => [scopedTag({ name: name.toUpperCase() })],
    fetch: () =>
      Effect.gen(function* () {
        yield* Effect.scope
        return (yield* Database).value
      }),
  })
  expectTypeOf(entry).toMatchTypeOf<Query.Any>()
  expectTypeOf(entry.invalidate).parameters.toEqualTypeOf<[value: { readonly name: string }]>()
  expectTypeOf(entry.invalidateAll).toMatchTypeOf<Effect.Effect<void, never, Store.Ports>>()
  // @ts-expect-error Lifetime is owned by the fetcher and cannot be disabled by a caller.
  readQuery(entry.definition, { name: "alice" }, () => Effect.succeed(0), { force: false, lends: false })
  const args = { name: "alice" }
  const raw = Effect.flatMap(entry.fetcher, (fetch) => fetch(args, options))
  expectTypeOf<Effect.Services<typeof raw>>().toEqualTypeOf<Database | Scope.Scope>()
  const read = readQuery(entry.definition, args, () => Effect.map(Database, (db) => db.value))
  expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<Database | Store.Ports>()
  const get = entry.get(args)
  expectTypeOf<Effect.Services<typeof get>>().toEqualTypeOf<Database | Store.Ports>()
  expectTypeOf(entry.definition.tags).parameter(0).toEqualTypeOf<{ readonly name: string }>()
  const services = Layer.merge(layerMemory, Layer.succeed(Database, { value: 7 }))
  expect(await Effect.runPromise(get.pipe(Effect.provide(services)))).toBe(7)
})

it("checks each reader's expected error when it joins another query's fetch", async () => {
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const unblock = yield* Deferred.make<void>()
      const text = Query.define("test/contracts/shared", {
        success: Schema.Number,
        error: Schema.String,
        fetch: () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(unblock)
            return yield* Effect.fail("offline")
          }),
      })
      let fetched = false
      const numbers = Query.define("test/contracts/shared", {
        success: Schema.Number,
        error: Schema.Number,
        fetch: () =>
          Effect.sync(() => {
            fetched = true
            return 42
          }),
      })
      const producer = yield* Effect.forkChild(Effect.result(text.get({})), { startImmediately: true })
      yield* Deferred.await(started)
      const reader = yield* Effect.forkChild(Effect.exit(numbers.get({})), { startImmediately: true })
      yield* Deferred.succeed(unblock, undefined)
      return { producer: yield* Fiber.join(producer), reader: yield* Fiber.join(reader), fetched }
    }).pipe(Effect.provide(layerMemory)),
  )
  expect(result.producer).toMatchObject({ _tag: "Failure", failure: "offline" })
  expect(result.fetched).toBe(false)
  expect(Exit.isFailure(result.reader) && Cause.squash(result.reader.cause)).toBeInstanceOf(QueryContractMismatch)
})

it("keeps an ordinary loader's error with its producer when two routes share a value schema", async () => {
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const secondRead = yield* Deferred.make<void>()
      const unblock = yield* Deferred.make<void>()
      const text = Route.define({
        id: "text",
        key: () => "shared",
        dataSchema: Schema.Number,
        load: (): Effect.Effect<number, string> =>
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(unblock)
            return yield* Effect.fail("offline")
          }),
      })
      const numbers = Route.define({
        id: "numbers",
        key: () => "shared",
        dataSchema: Schema.Number,
        load: (): Effect.Effect<number, number> => Effect.fail(42),
      })
      const routes = Route.tree([
        { path: "/text", route: text },
        { path: "/numbers", route: numbers },
      ])
      const store = yield* Store.Store
      let reads = 0
      const ports = Store.context(store)
      const observed = Store.over(
        sessions((session) => ({
          ...session,
          lookup: (name, options, loading) =>
            Effect.gen(function* () {
              if (++reads === 2) yield* Deferred.succeed(secondRead, undefined)
              return yield* session.lookup(name, options, loading)
            }),
        }))(Context.get(ports, Cache.Cache)),
        Context.get(ports, Loads.Loads),
      )
      const open = (path: string) =>
        Router.make({ routes }).pipe(
          Store.provide(observed),
          Effect.provide(Navigation.layerMemory("https://app.test" + path)),
        )
      const a = yield* open("/text")
      yield* Deferred.await(started)
      const b = yield* open("/numbers")
      yield* Deferred.await(secondRead)
      yield* Deferred.succeed(unblock, undefined)
      yield* a.firstScreen
      yield* b.firstScreen
      return [a.snapshot().screen, b.snapshot().screen]
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  )
  expect(result).toMatchObject([
    { _tag: "Failed", error: { _tag: "LoadFailed", error: "offline" } },
    { _tag: "Failed", error: { _tag: "LoadDefect" } },
  ])
})

it("claims a no-store hydration value before later writes can reach the mounted page", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = Query.define("test/contracts/once", { success: Schema.Number, fetch: () => Effect.succeed(99) })
      const key = yield* query.keyOfEffect({})
      const routes = Route.tree([
        { path: "/", route: Route.define({ id: "number", query: () => Route.query(query, {}) }) },
      ])
      const router = yield* Router.make({
        routes,
        hydrate: {
          entries: [],
          identity: "",
          initialData: [{ key, query: query.definition.name, value: 5 }],
        },
      })
      yield* router.firstScreen
      const store = yield* Store.Store
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 5 })
      expect(store.peek(key)._tag).toBe("None")
      const write = yield* Effect.exit(store.set(Store.key(key, Schema.String), "wrong"))
      expect(Exit.isFailure(write) && Cause.squash(write.cause)).toMatchObject({ _tag: "InvalidCacheWrite" })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it("does not pass the layout's decoded no-store answer to an incompatible page under the same query name", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const name = "test/contracts/once-collision"
      const numbers = Query.define(name, { success: Schema.Number, fetch: () => Effect.succeed(99) })
      const words = Query.define(name, { success: Schema.String, fetch: () => Effect.succeed("client") })
      const key = yield* numbers.keyOfEffect({})
      const layout = Route.define({ id: "layout", query: () => Route.query(numbers, {}) })
      let resourcesCalled = false
      const page = Route.define({
        id: "page",
        query: () => Route.query(words, {}),
        resources: () => {
          resourcesCalled = true
          return {}
        },
      })
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", layout, index: page }]),
        hydrate: {
          entries: [],
          identity: "",
          initialData: [{ key, query: name, value: 5 }],
        },
      })
      yield* router.firstScreen
      expect(resourcesCalled).toBe(false)
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Failed",
        routeId: "page",
        error: { _tag: "LoadDefect" },
        layouts: [{ routeId: "layout", data: 5 }],
      })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it("refuses a history snapshot before seeding a key already owned by another codec", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = Query.define("test/contracts/seed", { success: Schema.Number, fetch: () => Effect.succeed(99) })
      const key = yield* query.keyOfEffect({})
      const routes = Route.tree([
        { path: "/", route: Route.define({ id: "number", persist: true, query: () => Route.query(query, {}) }) },
      ])
      const store = yield* Store.Store
      yield* store.set(Store.key(key, Schema.String), "owned")
      const version = yield* store.version(key)
      const navigation = yield* Navigation.Navigation
      navigation.setState({ adeptus: { data: { href: "/", key, version, value: 5 } } })
      const router = yield* Router.make({ routes })
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))
