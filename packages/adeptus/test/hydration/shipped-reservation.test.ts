import { Deferred, Effect, Fiber, HashMap, Layer, Option, Schema, SchemaGetter, Stream } from "effect"
import { assert, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import * as Navigation from "../../src/navigation"
import { isRouteQuery } from "../../src/core/query/RouteQuery"
import * as Shipped from "../../src/core/router/firstscreen/Shipped"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

it.effect.each(["no-stream", "no-render", "eof"] as const)(
  "falls back once when late delivery is unavailable (%s)",
  (mode) =>
    Effect.gen(function* () {
      let fetches = 0
      let subscriptions = 0
      const cover = Query.define("test/incomplete/cover", {
        success: Schema.String,
        fetch: () =>
          Effect.sync(() => {
            fetches++
            return "client"
          }),
      })
      const key = yield* cover.keyOfEffect({})
      const page = Route.define({
        id: "books",
        load: () => Effect.succeed("books"),
        resources: () => ({ cover: Route.query(cover, {}) }),
      })
      const router = yield* Router.make({
        routes: Route.tree([{ path: "/", route: page }]),
        hydrate: {
          identity: "",
          entries: [],
          pending: [{ key, query: cover.definition.name }],
          ...(mode !== "no-render" && { render: "books" }),
          ...(mode !== "no-stream" && {
            late: Stream.suspend(() => {
              subscriptions++
              return Stream.empty
            }),
          }),
        },
      })
      const ready = yield* Stream.runHead(
        Stream.filter(
          router.changes,
          ({ screen }) => screen._tag === "Ready" && screen.resources.cover._tag === "Ready",
        ),
      )
      expect(Option.getOrThrow(ready).screen).toMatchObject({ resources: { cover: { value: "client" } } })
      expect(fetches).toBe(1)
      expect(subscriptions).toBe(mode === "eof" ? 1 : 0)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory("https://app.test/"))),
    ),
)

it.effect("two bindings share a late entry being decoded when the first screen finishes", () =>
  Effect.gen(function* () {
    const decoding = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    let decodes = 0
    let fetches = 0
    const cover = Query.define("test/shared-late/cover", {
      success: Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transformEffect((value) =>
            Effect.gen(function* () {
              decodes++
              yield* Deferred.succeed(decoding, undefined)
              yield* Deferred.await(release)
              return value
            }),
          ),
          encode: SchemaGetter.transform((value) => value),
        }),
      ),
      fetch: () =>
        Effect.sync(() => {
          fetches++
          return "client"
        }),
    })
    const page = Route.define({
      id: "books",
      load: () => Effect.succeed("books"),
      resources: () => ({ large: Route.query(cover, {}), small: Route.query(cover, {}) }),
    })
    const key = cover.keyOf({})!
    const query = "test/shared-late/cover"
    const router = yield* Router.make({
      routes: Route.tree([{ path: "/", route: page }]),
      hydrate: {
        identity: "",
        render: "books",
        entries: [],
        pending: [{ key, query }],
        late: Stream.make({
          identity: "",
          render: "books",
          entry: {
            key,
            query,
            lifetime: { freshFor: 60_000, usableFor: null },
            result: { _tag: "Success", value: "server" },
          },
        }),
      },
    })
    yield* Deferred.await(decoding)
    yield* router.firstScreen
    yield* Deferred.succeed(release, undefined)
    const ready = Option.getOrThrow(
      yield* Stream.runHead(
        router.changes.pipe(
          Stream.filter(
            ({ screen }) =>
              screen._tag === "Ready" &&
              screen.resources.large._tag === "Ready" &&
              screen.resources.small._tag === "Ready",
          ),
        ),
      ),
    )
    expect(fetches).toBe(0)
    expect(decodes).toBe(1)
    expect(ready.screen).toMatchObject({ resources: { large: { value: "server" }, small: { value: "server" } } })
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(headless, layerMemory, Navigation.layerMemory("https://app.test/"))),
  ),
)

const reservation = Effect.gen(function* () {
  const shipped = yield* Shipped.make()
  const decoding = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const stopped = yield* Deferred.make<void>()
  const query = Query.define("test/shared-late/detail", {
    success: Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) =>
          Effect.andThen(Deferred.succeed(decoding, undefined), Effect.as(Deferred.await(release), value)).pipe(
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    ),
    fetch: () => Effect.succeed("client"),
  })
  const key = query.keyOf({})!
  yield* shipped.reserve(key, query.definition.name, Effect.succeed(true))
  const arrive = shipped.arrive(key, {
    entry: {
      key,
      query: "test/shared-late/detail",
      lifetime: { freshFor: 60_000, usableFor: null },
      result: { _tag: "Success", value: "server" },
    },
    receivedAt: Option.none(),
  })
  const asked = Route.query(query, {})
  assert(isRouteQuery(asked))
  const read = shipped.bindShipped(key, asked, "books", () => true)
  return { key, query, read, arrive, decoding, release, stopped, shipped }
})

it.effect("a suspended private decode cannot revoke a stored value after its last consenting binding changes", () =>
  Effect.gen(function* () {
    const { key, query, decoding, release, shipped } = yield* reservation
    const store = yield* Store.Store
    yield* shipped.endReservations
    yield* store.adopt(key, "previous", {
      lifetime: { freshFor: 60_000, usableFor: null },
      schema: query.definition.success,
    })
    yield* shipped.reserve(key, query.definition.name, Effect.succeed(true))
    let active = true
    const read = shipped.bindShipped(
      key,
      Route.query(query, {}, { delivery: "hydrate-no-store" }),
      "books",
      () => active,
    )
    yield* shipped.arrive(key, {
      entry: {
        key,
        query: query.definition.name,
        lifetime: { freshFor: 0, usableFor: 0 },
        result: { _tag: "Once", value: "server" },
      },
      receivedAt: Option.none(),
    })
    const reader = yield* Effect.forkChild(read)
    yield* Deferred.await(decoding)
    active = false
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(reader)).toEqual({ _tag: "Missing" })
    expect(Option.getOrThrow(store.peek(key)).data).toBe("previous")
    expect(shipped.isReserved(key, query.definition.name)).toBe(false)
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("drops a buffered frame when the initial screen never binds its resource", () =>
  Effect.gen(function* () {
    const shipped = yield* Shipped.make()
    const key = Store.DataKey.make("unbound")
    const query = "test/unbound"
    yield* shipped.reserve(key, query, Effect.succeed(true))
    yield* shipped.arrive(key, {
      entry: { key, query, lifetime: { freshFor: 0, usableFor: 0 }, result: { _tag: "Once", value: "server" } },
      receivedAt: Option.none(),
    })
    yield* shipped.releaseUnused
    expect(shipped.isReserved(key, query)).toBe(false)
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("interrupting the first reader leaves the adoption running for the second", () =>
  Effect.gen(function* () {
    const { read, arrive, decoding, release, stopped, key, shipped } = yield* reservation
    const first = yield* Effect.forkChild(read, { startImmediately: true })
    const second = yield* Effect.forkChild(read, { startImmediately: true })
    yield* arrive
    yield* Deferred.await(decoding)
    yield* Fiber.interrupt(first)
    expect(yield* Deferred.isDone(stopped)).toBe(false)
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(second)).toEqual({ _tag: "Adopted" })
    expect(shipped.isReserved(key, "test/shared-late/detail")).toBe(false)
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("the last reader may leave before arrival, and abandons an in-flight decode when it leaves after", () =>
  Effect.gen(function* () {
    const { read, arrive, decoding, stopped, key, shipped } = yield* reservation
    const waiting = yield* Effect.forkChild(read, { startImmediately: true })
    yield* Fiber.interrupt(waiting)
    expect(shipped.isReserved(key, "test/shared-late/detail")).toBe(true)
    yield* arrive
    const decodingReader = yield* Effect.forkChild(read, { startImmediately: true })
    yield* Deferred.await(decoding)
    yield* Fiber.interrupt(decodingReader)
    expect(yield* Deferred.isDone(stopped)).toBe(true)
    expect(shipped.isReserved(key, "test/shared-late/detail")).toBe(false)
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("both readers refuse an entry if a newer value is written while decoding", () =>
  Effect.gen(function* () {
    const { read, arrive, decoding, release, key, shipped } = yield* reservation
    const store = yield* Store.Store
    const first = yield* Effect.forkChild(read, { startImmediately: true })
    const second = yield* Effect.forkChild(read, { startImmediately: true })
    yield* arrive
    yield* Deferred.await(decoding)
    yield* store.set(Store.key(key, Schema.String), "newer")
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(first)).toEqual({ _tag: "Missing" })
    expect(yield* Fiber.join(second)).toEqual({ _tag: "Missing" })
    expect(Option.getOrThrow(store.peek(key)).data).toBe("newer")
    expect(shipped.isReserved(key, "test/shared-late/detail")).toBe(false)
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("shares a shipped failure only with matching error contracts and assigns each reader its own route id", () =>
  Effect.gen(function* () {
    const name = "test/shared-late/failure"
    const key = Store.DataKey.make("shared")
    const decoding = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const error = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) =>
          Effect.andThen(Deferred.succeed(decoding, undefined), Effect.as(Deferred.await(release), value)),
        ),
        encode: SchemaGetter.transform((value) => value),
      }),
    )
    const source = Query.define(name, { success: Schema.Number, error, fetch: () => Effect.succeed(1) })
    const numbers = Query.define(name, {
      success: Schema.Number,
      error: Schema.Number,
      fetch: () => Effect.succeed(2),
    })
    const text = Route.query(source, {})
    const other = Route.query(numbers, {})
    const shipped = yield* Shipped.make()
    yield* shipped.reserve(key, name, Effect.succeed(true))
    yield* shipped.arrive(key, {
      receivedAt: Option.none(),
      entry: {
        key,
        query: name,
        lifetime: { freshFor: 10, usableFor: null },
        result: { _tag: "Failure", error: "offline" },
      },
    })
    const first = yield* Effect.forkChild(
      shipped.bindShipped(key, text, "layout", () => true),
      { startImmediately: true },
    )
    yield* Deferred.await(decoding)
    const second = yield* Effect.forkChild(
      shipped.bindShipped(key, text, "page", () => true),
      { startImmediately: true },
    )
    expect(yield* shipped.bindShipped(key, other, "numbers", () => true)).toEqual({ _tag: "Missing" })
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(first)).toMatchObject({ _tag: "Failed", error: { error: "offline", routeId: "layout" } })
    expect(yield* Fiber.join(second)).toMatchObject({ _tag: "Failed", error: { error: "offline", routeId: "page" } })
    yield* shipped.acceptFailure(key, text, "offline")
    expect(yield* shipped.acceptFailure(key, other, "offline")).toEqual(Option.none())
    expect(shipped.first.failureOf(key, other, "numbers")).toEqual(Option.none())
    expect(Option.getOrThrow(shipped.first.failureOf(key, text, "page"))).toMatchObject({
      error: "offline",
      routeId: "page",
    })
    shipped.first.end()
    expect(shipped.first.failureOf(key, text, "page")).toEqual(Option.none())
  }).pipe(Effect.provide(layerMemory)),
)

it.effect("a render entry naming a different query cannot satisfy the reservation for the same key", () =>
  Effect.gen(function* () {
    const source = Query.define("test/shared-late/expected", {
      success: Schema.Number,
      fetch: () => Effect.succeed(1),
    })
    const other = Query.define("test/shared-late/unexpected", {
      success: Schema.Number,
      fetch: () => Effect.succeed(2),
    })
    const asked = Route.query(source, {})
    const key = yield* source.keyOfEffect({})
    const shipped = yield* Shipped.make()
    yield* shipped.reserve(key, source.definition.name, Effect.succeed(true))
    expect(yield* shipped.bindShipped(key, Route.query(other, {}), "other", () => true)).toEqual({ _tag: "Missing" })
    yield* shipped.arrive(key, {
      receivedAt: Option.none(),
      entry: {
        key,
        query: other.definition.name,
        lifetime: { freshFor: 10, usableFor: null },
        result: { _tag: "Success", value: 3 },
      },
    })
    yield* shipped.releaseReserved
    expect(yield* shipped.bindShipped(key, asked, "page", () => true)).toEqual({ _tag: "Missing" })
    expect((yield* Store.Store).peek(key)).toEqual(Option.none())
  }).pipe(Effect.provide(layerMemory)),
)

const shared = Store.ports(Cache.atomic(Cache.atomicMemory))

it.effect("a suspended SSR decoder cannot publish into another session with the same empty version", () =>
  Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const { key, read, arrive, decoding, release, shipped } = yield* reservation
    yield* arrive
    const reading = yield* Effect.forkChild(read)
    yield* Deferred.await(decoding)
    yield* store.rotate("another account")
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(reading)).toEqual({ _tag: "Missing" })
    expect(yield* store.version(key)).toBe("")
    expect(Option.isNone(store.peek(key))).toBe(true)
    expect(shipped.hasReservations()).toBe(false)
  }).pipe(Effect.provide(shared)),
)

it.effect("a delayed SSR answer yields to a second session's commit", () =>
  Effect.gen(function* () {
    const db = yield* Cache.AtomicStorage
    const open = () => Layer.build(Store.ports(Cache.atomic(Layer.succeed(Cache.AtomicStorage, db))))
    const local = yield* open()
    const remote = yield* Effect.provide(Store.fromPorts, yield* open())
    const { key, read, arrive, decoding, release } = yield* Effect.provide(reservation, local)
    yield* arrive
    const reading = yield* Effect.forkChild(read)
    yield* Deferred.await(decoding)
    yield* remote.adopt(key, "remote", { schema: Schema.String, lifetime: { freshFor: 60000, usableFor: null } })
    const version = yield* remote.version(key)
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(reading)).toEqual({ _tag: "Missing" })
    expect(yield* remote.version(key)).toBe(version)
  }).pipe(Effect.provide(Cache.atomicMemory)),
)

for (const mode of ["conflict", "refusal", "none"] as const) {
  it.effect(`a late SSR frame distinguishes a rejected publication from one-shot delivery (${mode})`, () =>
    Effect.gen(function* () {
      const db = yield* Cache.AtomicStorage
      const adapter = Layer.succeed(Cache.AtomicStorage, {
        ...db,
        commit: (batch) => {
          if (!HashMap.size(batch.writes)) return db.commit(batch)
          if (mode === "conflict") return Effect.succeed(false)
          return Effect.fail(
            new Cache.CacheStorageError({ key: Store.DataKey.make("detail"), operation: "set", cause: "quota" }),
          )
        },
      })
      const ports = yield* Layer.build(Store.ports(mode === "none" ? Cache.none : Cache.atomic(adapter)))
      const { key, read, arrive, release } = yield* Effect.provide(reservation, ports)
      yield* arrive
      yield* Deferred.succeed(release, undefined)
      const decision = yield* read
      expect(decision._tag).toBe(mode === "none" ? "Delivered" : "Missing")
      const store = yield* Effect.provide(Store.fromPorts, ports)
      expect(Option.isNone(store.peek(key))).toBe(true)
    }).pipe(Effect.provide(Cache.atomicMemory)),
  )
}

it.effect("the inline SSR decision stays with the session that began decoding", () =>
  Effect.gen(function* () {
    const store = yield* Store.fromPorts
    const { key, query, decoding, release, shipped } = yield* reservation
    const asked = Route.query(query, {})
    assert(isRouteQuery(asked))
    const frame = {
      entry: {
        key,
        query: query.definition.name,
        lifetime: { freshFor: 60000, usableFor: null },
        result: { _tag: "Success", value: "inline" },
      },
      receivedAt: Option.none(),
    } as const
    const taking = yield* Effect.forkChild(shipped.accept(key, asked, frame, "inline"))
    yield* Deferred.await(decoding)
    yield* store.rotate("other")
    yield* Deferred.succeed(release, undefined)
    expect(Option.isNone(yield* Fiber.join(taking))).toBe(true)
    expect(yield* store.version(key)).toBe("")
    expect(shipped.first.wasShipped(key, asked)).toBe(false)
  }).pipe(Effect.provide(shared)),
)
