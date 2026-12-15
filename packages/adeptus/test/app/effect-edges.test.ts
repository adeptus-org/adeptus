// Effect contracts at the edges: a lock's Scope, a state the memory history cannot
// clone, a route key's failures, redirect loops, the store's clock and a loader's Scope.
import { Cause, Clock, Context, Effect, Exit, Layer, Result, Schema, SchemaGetter, Scope, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { AsyncQueryKey, InvalidQueryArgs, Query, QueryKeyDefect, RedirectLoop, Route, Router } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import * as KeyedLock from "../../src/core/loads/KeyedLock"
import { lifetimeOf } from "../support/lifetime"
import * as Caches from "../../src/cache"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const app = Layer.merge(layerMemory, Navigation.layerMemory("https://example.test/"))

it("a key's lock leaves the Scope of what it runs to its caller", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const locks = yield* KeyedLock.make
      const events: Array<string> = []
      const caller = yield* Scope.make()
      yield* locks
        .withLock("a")(Effect.addFinalizer(() => Effect.sync(() => events.push("released"))))
        .pipe(Scope.provide(caller))
      // Before, the lock's own `Effect.scoped` took it: released as the lock was let go.
      expect(events).toEqual([])
      expect(yield* locks.held).toEqual([])
      yield* Scope.close(caller, Exit.void)
      expect(events).toEqual(["released"])
    }).pipe(Effect.scoped),
  ))

it("the memory history keeps what it had when a state cannot be cloned, as the browser's does", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { backend } = yield* Navigation.makeMemory("https://example.test/")
      expect(yield* backend.setState({ kept: true })).toBe(true)
      expect(yield* backend.setState({ fn: () => undefined })).toBe(false)
      expect(yield* backend.currentState).toEqual({ kept: true })
    }),
  ))

it("a route's key is a Result for code that will not throw: its three failures by their tag", () => {
  const asyncText = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((text) => text),
      encode: SchemaGetter.transformEffect((text) => Effect.promise(async () => text.toUpperCase())),
    }),
  )
  const dying = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      decode: SchemaGetter.transform((text) => text),
      encode: SchemaGetter.transform((): string => {
        throw new Error("the encoder broke")
      }),
    }),
  )
  const short = Schema.String.check(Schema.isMaxLength(3))
  class Async extends Query.Service<Async>()("test/effect-edges/Async", {
    args: { name: asyncText },
    success: Schema.String,
  }) {}
  class Dying extends Query.Service<Dying>()("test/effect-edges/Dying", {
    args: { name: dying },
    success: Schema.String,
  }) {}
  class Short extends Query.Service<Short>()("test/effect-edges/Short", {
    args: { name: short },
    success: Schema.String,
  }) {}
  const params = Schema.Struct({ name: Schema.String })
  const address = (name: string) => ({ params: { name }, url: new URL(`https://app.test/p/${name}`) })
  const sync = Route.define({ id: "sync", params, query: ({ params }) => Route.query(Short, { name: params.name }) })
  const asynchronous = Route.define({
    id: "async",
    params,
    query: ({ params }) => Route.query(Async, { name: params.name }),
  })
  const broken = Route.define({
    id: "broken",
    params,
    query: ({ params }) => Route.query(Dying, { name: params.name }),
  })

  const found = sync.cacheKeyResult(address("ada"))
  expect(Result.isSuccess(found) && found.success.name).toBe(sync.cacheKey(address("ada")).name)

  const refused = sync.cacheKeyResult(address("lovelace"))
  expect(Result.isFailure(refused) && refused.failure).toBeInstanceOf(InvalidQueryArgs)
  expect(() => sync.cacheKey(address("lovelace"))).toThrow(InvalidQueryArgs)

  const suspended = asynchronous.cacheKeyResult(address("ada"))
  expect(Result.isFailure(suspended) && suspended.failure).toBeInstanceOf(AsyncQueryKey)
  expect(() => asynchronous.cacheKey(address("ada"))).toThrow(AsyncQueryKey)

  const died = broken.cacheKeyResult(address("ada"))
  expect(Result.isFailure(died) && died.failure).toBeInstanceOf(QueryKeyDefect)
  expect(() => broken.cacheKey(address("ada"))).toThrow(QueryKeyDefect)
})

it("guards that lead round fail the route with a RedirectLoop, told apart by its tag", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const home = Route.define({ id: "home", load: () => Effect.void })
        const a = Route.define({ id: "a", load: () => Effect.void, guard: () => Route.redirect("/b") })
        const b = Route.define({ id: "b", load: () => Effect.void, guard: () => Route.redirect("/a") })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/a", route: a },
            { path: "/b", route: b },
          ]),
        })
        yield* router.firstScreen
        yield* Effect.exit(router.navigate("/a"))
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
        const screen = router.snapshot().screen
        if (screen._tag !== "Failed" || screen.error._tag !== "LoadDefect")
          return expect.unreachable("a LoadDefect was expected")
        const defect = Cause.findDefect(screen.error.cause)
        expect(Result.isSuccess(defect) && defect.success).toBeInstanceOf(RedirectLoop)
        expect(Result.isSuccess(defect) && defect.success).toMatchObject({ _tag: "RedirectLoop" })
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))

it("the store reads one clock, its own, whatever clock the fiber that asks has", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Caches.make
      const own = yield* Clock.Clock
      // Another clock, a day ahead, in the fiber that asks.
      const ahead = Clock.Clock.of({
        ...own,
        currentTimeMillisUnsafe: () => own.currentTimeMillisUnsafe() + 86_400_000,
        currentTimeMillis: Effect.sync(() => own.currentTimeMillisUnsafe() + 86_400_000),
      })
      const lifetime = { freshFor: 1_000, usableFor: 5_000 }
      // Written by a fiber with the other clock, asked by one with the store's.
      const first = Store.key("first", Schema.Number)
      yield* store.adopt(first.name, 42, { lifetime }).pipe(Effect.provideService(Clock.Clock, ahead))
      expect(yield* lifetimeOf(store, first.name)).toEqual(Option.some(lifetime))
      // And the other way round: it has not expired a day early.
      const second = Store.key("second", Schema.Number)
      yield* store.adopt(second.name, 42, { lifetime })
      expect(yield* lifetimeOf(store, second.name).pipe(Effect.provideService(Clock.Clock, ahead))).toEqual(
        Option.some(lifetime),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer()),
      ),
    ),
  ))

it("a Layer returning its entire context cannot override the loader's Scope", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        class Token extends Context.Service<Token, string>()("test/effect-edges/Token") {}
        const events: Array<string> = []
        const page = Route.define({
          id: "page",
          // Intentionally include the Layer's own Scope and span in its output.
          provides: Layer.effectContext(
            Effect.map(Effect.context<never>(), (context) => Context.add(context, Token, "t")),
          ),
          load: () =>
            Effect.gen(function* () {
              yield* Effect.addFinalizer(() => Effect.sync(() => events.push("released")))
              return yield* Token
            }),
        })
        const home = Route.define({ id: "home", load: () => Effect.void })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/page", route: page },
          ]),
        })
        yield* router.firstScreen
        yield* router.navigate("/page")
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "t" })
        // The finalizer belongs to the load and must run before the branch closes.
        expect(events).toEqual(["released"])
      }).pipe(Effect.scoped, Effect.provide(app)),
      headless,
    ),
  ))
