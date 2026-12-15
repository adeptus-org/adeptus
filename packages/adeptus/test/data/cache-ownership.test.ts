import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const numbers = Route.define({
  id: "numbers",
  key: () => "shared",
  staleTime: "1 minute",
  load: () => Effect.succeed(42),
})
const words = Route.define({
  id: "words",
  key: () => "shared",
  staleTime: "1 minute",
  load: () => Effect.succeed("hello"),
})

it.each(["initial", "immediate"] as const)(
  "retains data and resource claims during a slow %s decision, then releases them",
  (mode) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const layoutReady = yield* Deferred.make<void>()
        const resourceReady = yield* Deferred.make<void>()
        const detail = Query.define("ownership/slow-layout", {
          success: Schema.Number,
          freshness: "http",
          fetch: (_, { respond }) =>
            Effect.withFiber((fiber) =>
              Effect.sync(() => {
                Deferred.doneUnsafe(resourceReady, Effect.asVoid(Fiber.await(fiber)))
                respond(new Headers({ "cache-control": "no-store" }))
                return 7
              }),
            ),
        })
        const page = Route.define({
          id: "page",
          commit: "immediate",
          key: () => "page-data",
          freshness: "http",
          load: ({ respond }) =>
            Effect.sync(() => {
              respond?.(new Headers({ "cache-control": "no-store" }))
              return 42
            }),
          resources: () => ({ detail: Route.query(detail, {}) }),
        })
        const layout = Route.define({ id: "slow", load: () => Deferred.await(layoutReady) })
        const other = Route.define({ id: "other", load: () => Effect.void })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/other", route: other },
            { path: "/", layout, children: [{ path: "page", route: page }] },
          ]),
        }).pipe(
          Effect.provide(
            Navigation.layerMemory(mode === "initial" ? "https://app.test/page" : "https://app.test/other"),
          ),
        )
        if (mode === "immediate") {
          yield* router.firstScreen
          yield* router.navigate("/page")
          expect(router.snapshot().screen._tag).toBe("Loading")
        }
        yield* Deferred.await(resourceReady)
        const resourceKey = detail.keyOf({})!
        yield* TestClock.adjust("10 minutes")
        for (const key of ["page-data", resourceKey]) {
          expect(router.store.peek(key)).toEqual(Option.none())
          const conflicting = yield* Effect.exit(router.store.set(Store.key(key, Schema.String), "wrong"))
          expect(Exit.isFailure(conflicting) && Cause.squash(conflicting.cause)).toBeInstanceOf(Store.InvalidCacheWrite)
        }
        yield* Deferred.succeed(layoutReady, undefined)
        yield* Stream.runHead(
          Stream.filter(
            router.changes,
            ({ screen }) =>
              screen._tag === "Ready" &&
              screen.routeId === page.id &&
              screen.resources.detail._tag === "Ready" &&
              screen.resources.detail.value === 7,
          ),
        )
        expect(router.snapshot().screen).toMatchObject({ data: 42 })
        yield* router.navigate("/other")
        yield* TestClock.adjust("10 minutes")
        for (const key of ["page-data", resourceKey])
          yield* router.store.set(Store.key(key, Schema.String), "available")
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)), Effect.provide(TestClock.layer())),
    ),
)

it("delivers an invalid resource key as a defect even if its fallback name has a cached value", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let calls = 0
      const detail = Query.define("ownership/invalid", {
        args: { rank: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 10 })) },
        success: Schema.Number,
        fetch: () => Effect.sync(() => ++calls),
      })
      const page = Route.define({
        id: "page",
        key: () => "page-data",
        load: () => Effect.void,
        resources: () => ({ detail: Route.query(detail, { rank: 0 }) }),
      })
      const store = yield* Store.Store
      yield* store.set(Store.key("page-data#detail", Schema.String), "wrong")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* Stream.runHead(
        Stream.filter(
          router.changes,
          ({ screen }) => screen._tag === "Ready" && screen.resources.detail._tag === "Failed",
        ),
      )
      const { screen } = router.snapshot()
      if (
        screen._tag !== "Ready" ||
        screen.resources.detail._tag !== "Failed" ||
        screen.resources.detail.error._tag !== "LoadDefect"
      ) {
        throw new Error("Expected a failed resource")
      }
      expect(Cause.squash(screen.resources.detail.error.cause)).toMatchObject({ _tag: "InvalidQueryArgs" })
      expect(calls).toBe(0)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
    ),
  ))

it("preserves the owner of a no-store snapshot while the initial guard is waiting", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const guardEntered = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const query = Query.define("ownership/guarded", { success: Schema.Number, fetch: () => Effect.succeed(0) })
      const key = query.keyOf({})!
      const page = Route.define({
        id: "guarded",
        query: () => Route.query(query, {}),
        guard: () => Effect.andThen(Deferred.succeed(guardEntered, undefined), Deferred.await(release)),
      })
      const making = yield* Effect.forkChild(
        Router.make({
          routes: Route.tree([{ path: "/", route: page }]),
          hydrate: { identity: "", entries: [], initialData: [{ key, query: query.name, value: 42 }] },
        }),
      )
      yield* Deferred.await(guardEntered)
      yield* TestClock.adjust("10 minutes")
      const store = yield* Store.Store
      const wrong = yield* Effect.exit(store.set(Store.key(key, Schema.String), "other"))
      expect(Exit.isFailure(wrong) && Cause.squash(wrong.cause)).toBeInstanceOf(Store.InvalidCacheWrite)
      yield* Deferred.succeed(release, undefined)
      const router = yield* Fiber.join(making)
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: 42 })
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/"))),
      Effect.provide(TestClock.layer()),
    ),
  ))

it.each(["cache", "history", "once", "success", "failure"] as const)(
  "rejects invalid page query arguments before considering a %s entry under the address",
  (source) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const key = Store.DataKey.make("page:/")
        let fetches = 0,
          patches = 0,
          mutations = 0
        const value = Query.define("ownership/invalid-page", {
          args: { rank: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 10 })) },
          success: Schema.Number,
          error: Schema.String,
          staleTime: "1 hour",
          fetch: () => Effect.sync(() => ++fetches),
        })
        const page = Route.define({
          id: "page",
          query: () => Route.query(value, { rank: 0 }),
          persist: true,
          actions: ({ action }) => ({
            save: action({
              optimistic: ({ data }) => {
                patches++
                return data + 1
              },
              run: () => Effect.sync(() => ++mutations),
            }),
          }),
        })
        const store = yield* Store.Store
        if (source === "cache") yield* store.set(Store.key(key, Schema.Number), 77)
        const entry = { key, query: value.name, lifetime: { freshFor: 60_000, usableFor: null } }
        const memory = yield* Navigation.makeMemory("https://app.test/", {
          state: source === "history" ? { adeptus: { data: { href: "/", key, version: "", value: 77 } } } : undefined,
        })
        const router = yield* Router.make({
          routes: Route.tree([{ path: "/", route: page }]),
          hydrate: {
            identity: "",
            initialData: source === "once" ? [{ key, query: value.name, value: 77 }] : [],
            entries:
              source === "success"
                ? [{ ...entry, result: { _tag: "Success", value: 77 } }]
                : source === "failure"
                  ? [{ ...entry, result: { _tag: "Failure", error: "wrong failure" } }]
                  : [],
          },
        }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
        yield* router.firstScreen
        const { screen } = router.snapshot()
        if (screen._tag !== "Failed" || screen.error._tag !== "LoadDefect")
          throw new Error("Expected an invalid query key")
        expect(Cause.squash(screen.error.cause)).toMatchObject({ _tag: "InvalidQueryArgs" })
        expect((yield* Effect.flip(router.act(page, "save", "/")))._tag).toBe("ActionDefect")
        expect([fetches, patches, mutations]).toEqual([0, 0, 0])
        expect(Option.getOrNull(store.peek(key))?.data).toBe(source === "cache" ? 77 : undefined)
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
    ),
)

it("refuses a private key collision before a route can display or update another route's value", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/numbers", route: numbers },
          { path: "/words", route: words },
        ]),
      })
      yield* router.firstScreen
      yield* Effect.ignore(router.navigate("/words"))
      expect(router.snapshot().screen).toMatchObject({
        _tag: "Failed",
        routeId: "words",
        error: { _tag: "LoadDefect" },
      })
      const key = words.cacheKey({ params: {}, url: new URL("https://app.test/words") })
      let called = false
      const write = yield* Effect.exit(
        router.store.update(key, (word) => {
          called = true
          return word.toUpperCase()
        }),
      )
      expect(called).toBe(false)
      expect(Exit.isFailure(write) && Cause.squash(write.cause)).toBeInstanceOf(Store.InvalidCacheWrite)
      expect(Option.getOrNull(router.store.peek(key.name))?.data).toBe(42)
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://app.test/numbers"))),
    ),
  ))

it("preserves a shared reader's value and version when another schema tries to write, update or hydrate it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const number = Store.key("shared", Schema.Number)
      const text = Store.key("shared", Schema.String)
      yield* store.set(number, 42)
      const before = yield* store.version(number.name)
      let called = false
      for (const change of [
        store.set(text, "wrong"),
        store.update(text, (value) => {
          called = true
          return value.toUpperCase()
        }),
        store.adopt(number.name, "wrong", { schema: Schema.String, lifetime: { freshFor: 60_000, usableFor: null } }),
      ]) {
        const write = yield* Effect.exit(change)
        expect(Exit.isFailure(write) && Cause.squash(write.cause)).toBeInstanceOf(Store.InvalidCacheWrite)
      }
      expect(called).toBe(false)
      expect(yield* store.version(number.name)).toBe(before)
      expect(Option.getOrNull(store.peek(number.name))?.data).toBe(42)
    }).pipe(Effect.provide(layerMemory)),
  ))

it("leaves a name available when updating an absent entry or rejecting its first value", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const integers = Store.key("unused", Schema.Int)
      let called = false
      yield* store.update(integers, (value) => {
        called = true
        return value + 1
      })
      expect(called).toBe(false)
      const write = yield* Effect.exit(store.set(integers, 1.5))
      expect(Exit.isFailure(write) && Cause.squash(write.cause)).toBeInstanceOf(Store.InvalidCacheWrite)
      expect(yield* store.version("unused")).toBe("")
      expect(store.peek("unused")).toEqual(Option.none())
      yield* store.set(Store.key("unused", Schema.String), "first value")
      expect(Option.getOrNull(store.peek("unused"))?.data).toBe("first value")
    }).pipe(Effect.provide(layerMemory)),
  ))

it("refuses a conflicting reader while the first private loader is still in flight", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const slow = Route.define({
        id: "slow",
        key: () => "shared",
        load: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.as(Deferred.await(release), 42)),
      })
      const store = yield* Store.Store
      const first = yield* Effect.forkChild(
        Router.make({ routes: Route.tree([{ path: "/", route: slow }]) }).pipe(
          Effect.provide(Navigation.layerMemory("https://app.test/")),
        ),
      )
      yield* Deferred.await(started)
      const other = yield* Router.make({ routes: Route.tree([{ path: "/", route: words }]) }).pipe(
        Effect.provide(Navigation.layerMemory("https://other.test/")),
      )
      yield* other.firstScreen
      expect(other.snapshot().screen).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
      yield* Deferred.succeed(release, undefined)
      const router = yield* Fiber.join(first)
      yield* router.firstScreen
      expect(Option.getOrNull(store.peek("shared"))?.data).toBe(42)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  ))
