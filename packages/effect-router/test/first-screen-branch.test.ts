// The router is handed over at once unless its whole first screen can be drawn without
// the network: a page at hand under a layout that is not waits for nobody.
import { Deferred, Effect, Fiber, Layer, Option, Schema } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

describe("a first screen whose page is at hand and whose layout is not", () => {
  it("does not keep the router from being handed over", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const never = yield* Deferred.make<string>()
      const pageQ = Query.define("test/first-branch/page", { args: {}, success: Schema.String, fetch: () => Effect.succeed("page") })
      const shell = Route.define({ id: "shell", load: () => Deferred.await(never) })
      const page = Route.define({ id: "page", load: () => Route.query(pageQ, {}) })
      const store = yield* Store.make
      // The page's entry is in the store already, as a server's render would have put it.
      yield* store.set(Store.key<string>(pageQ.keyOf({})!), "page")
      const memory = yield* Navigation.makeMemory("https://app.test/s/p")
      const making = yield* Effect.forkChild(Router.make({ routes: Route.tree([{ path: "/s", layout: shell, children: [{ path: "p", route: page }] }]) }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
        Effect.provideService(Store.Store, store),
      ))
      yield* Effect.sleep("20 millis")
      expect(making.pollUnsafe()?._tag).toBe("Success")
      yield* Fiber.interrupt(making)
    })).pipe(
      Effect.provide(Layer.mergeAll(Session.anonymous, Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer())),
    ) as Effect.Effect<void, unknown, never>))
})

const services = Layer.mergeAll(Session.anonymous, Persistence.layerKvs.pipe(Layer.provideMerge(KeyValueStore.layerMemory)), TestClock.layer())

describe("a first screen already warm in the store it shares", () => {
  it("is drawn Ready at once, with no read of the network, the ordinary loader's memory too", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const reads: Array<string> = []
      const pageQ = Query.define("test/first-branch/warm-page", {
        args: {},
        success: Schema.String,
        staleTime: "1 minute",
        fetch: () => Effect.sync(() => (reads.push("page"), "page")),
      })
      const shell = Route.define({ id: "shell", staleTime: "1 minute", load: () => Effect.sync(() => (reads.push("shell"), "shell")) })
      const page = Route.define({ id: "page", load: () => Route.query(pageQ, {}) })
      const tree = Route.tree([{ path: "/s", layout: shell, children: [{ path: "p", route: page }] }])
      const store = yield* Store.make
      const open = Effect.gen(function*() {
        const memory = yield* Navigation.makeMemory("https://app.test/s/p")
        return yield* Router.make({ routes: tree }).pipe(
          Effect.provideService(Navigation.Navigation, memory.backend),
          Effect.provideService(Store.Store, store),
        )
      })
      const first = yield* open
      yield* first.firstScreen
      expect(reads).toEqual(["shell", "page"])
      const second = yield* open
      expect(second.snapshot().screen).toMatchObject({ _tag: "Ready", data: "page" })
      expect(reads).toEqual(["shell", "page"])
    })).pipe(Effect.provide(services))))
})

describe("a document reloaded, whose page does not persist", () => {
  it("draws the fresh answer the server's render shipped, without waiting for the network", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const never = yield* Deferred.make<string>()
      const pageQ = Query.define("test/first-branch/shipped-page", { args: {}, success: Schema.String, fetch: () => Deferred.await(never) })
      const page = Route.define({ id: "page", load: () => Route.query(pageQ, {}) })
      const memory = yield* Navigation.makeMemory("https://app.test/p", { activation: "reload" })
      const making = yield* Effect.forkChild(Router.make({
        routes: Route.tree([{ path: "/p", route: page }]),
        hydrate: {
          identity: "",
          entries: [{ key: pageQ.keyOf({})!, query: "test/first-branch/shipped-page", lifetime: { freshFor: 60_000, usableFor: null }, result: { _tag: "Success", value: "shipped" } }],
        },
      }).pipe(Effect.provideService(Navigation.Navigation, memory.backend)))
      yield* Effect.sleep("20 millis")
      const router = Option.getOrThrow(Option.fromUndefinedOr(making.pollUnsafe()?._tag === "Success" ? yield* Fiber.join(making) : undefined))
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "shipped" })
    })).pipe(Effect.provide(Layer.merge(services, Store.layerMemory)))))
})
