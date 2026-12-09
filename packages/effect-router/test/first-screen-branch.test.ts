// The router is handed over at once unless its whole first screen can be drawn without
// the network: a page at hand under a layout that is not waits for nobody.
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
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
