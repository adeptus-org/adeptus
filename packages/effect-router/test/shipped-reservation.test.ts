import { Deferred, Effect, Fiber, Layer, Option, Schema, SchemaGetter, Stream } from "effect"
import { assert, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"
import { isRouteQuery } from "../src/core/RouteQuery"
import * as Shipped from "../src/core/router/Shipped"

it("two bindings share a late entry being decoded when the first screen finishes", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const decoding = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    let decodes = 0
    let fetches = 0
    const cover = Query.define("test/shared-late/cover", {
      success: Schema.String.pipe(Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((value) => Effect.gen(function*() {
          decodes++
          yield* Deferred.succeed(decoding, undefined)
          yield* Deferred.await(release)
          return value
        })),
        encode: SchemaGetter.transform((value) => value),
      })),
      fetch: () => Effect.sync(() => {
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
        identity: "", render: "books", entries: [], pending: [{ key, query }],
        late: Stream.make({
          identity: "", render: "books",
          entry: { key, query, lifetime: { freshFor: 60_000, usableFor: null }, result: { _tag: "Success", value: "server" } },
        }),
      },
    })
    yield* Deferred.await(decoding)
    yield* router.firstScreen
    yield* Deferred.succeed(release, undefined)
    const ready = Option.getOrThrow(yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) =>
      screen._tag === "Ready" && screen.resources.large._tag === "Ready" && screen.resources.small._tag === "Ready"))))
    expect(fetches).toBe(0)
    expect(decodes).toBe(1)
    expect(ready.screen).toMatchObject({ resources: { large: { value: "server" }, small: { value: "server" } } })
  })).pipe(Effect.provide(Layer.mergeAll(Session.anonymous, Store.layerMemory, Navigation.layerMemory("https://app.test/"))))))

const reservation = Effect.gen(function*() {
  const shipped = yield* Shipped.make()
  const decoding = yield* Deferred.make<void>()
  const release = yield* Deferred.make<void>()
  const stopped = yield* Deferred.make<void>()
  const query = Query.define("test/shared-late/detail", {
    success: Schema.String.pipe(Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transformEffect((value) =>
        Effect.andThen(Deferred.succeed(decoding, undefined), Effect.as(Deferred.await(release), value))
          .pipe(Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)))),
      encode: SchemaGetter.transform((value) => value),
    })),
    fetch: () => Effect.succeed("client"),
  })
  const key = query.keyOf({})!
  yield* shipped.reserve(key)
  const arrive = shipped.arrive(key, {
    entry: { key, query: "test/shared-late/detail", lifetime: { freshFor: 60_000, usableFor: null }, result: { _tag: "Success", value: "server" } },
    receivedAt: Option.none(),
  })
  const asked = Route.query(query, {})
  assert(isRouteQuery(asked))
  const read = shipped.awaitShipped(key, asked, "books")
  return { key, read, arrive, decoding, release, stopped, shipped }
})

it("interrupting the first reader leaves the adoption running for the second", () =>
  Effect.runPromise(Effect.gen(function*() {
    const { read, arrive, decoding, release, stopped, key, shipped } = yield* reservation
    const first = yield* Effect.forkChild(read, { startImmediately: true })
    const second = yield* Effect.forkChild(read, { startImmediately: true })
    yield* arrive
    yield* Deferred.await(decoding)
    yield* Fiber.interrupt(first)
    expect(yield* Deferred.isDone(stopped)).toBe(false)
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(second)).toEqual({ _tag: "Adopted" })
    expect(shipped.isReserved(key)).toBe(false)
  }).pipe(Effect.provide(Store.layerMemory))))

it("the last reader may leave before arrival, and abandons an in-flight decode when it leaves after", () =>
  Effect.runPromise(Effect.gen(function*() {
    const { read, arrive, decoding, stopped, key, shipped } = yield* reservation
    const waiting = yield* Effect.forkChild(read, { startImmediately: true })
    yield* Fiber.interrupt(waiting)
    expect(shipped.isReserved(key)).toBe(true)
    yield* arrive
    const decodingReader = yield* Effect.forkChild(read, { startImmediately: true })
    yield* Deferred.await(decoding)
    yield* Fiber.interrupt(decodingReader)
    expect(yield* Deferred.isDone(stopped)).toBe(true)
    expect(shipped.isReserved(key)).toBe(false)
  }).pipe(Effect.provide(Store.layerMemory))))

it("both readers refuse an entry if a newer value is written while decoding", () =>
  Effect.runPromise(Effect.gen(function*() {
    const { read, arrive, decoding, release, key, shipped } = yield* reservation
    const store = yield* Store.Store
    const first = yield* Effect.forkChild(read, { startImmediately: true })
    const second = yield* Effect.forkChild(read, { startImmediately: true })
    yield* arrive
    yield* Deferred.await(decoding)
    yield* store.set(Store.key<string>(key), "newer")
    yield* Deferred.succeed(release, undefined)
    expect(yield* Fiber.join(first)).toEqual({ _tag: "Missing" })
    expect(yield* Fiber.join(second)).toEqual({ _tag: "Missing" })
    expect(Option.getOrThrow(store.peek(key)).data).toBe("newer")
    expect(shipped.isReserved(key)).toBe(false)
  }).pipe(Effect.provide(Store.layerMemory))))
