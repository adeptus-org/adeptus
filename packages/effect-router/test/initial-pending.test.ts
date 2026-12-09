// The document's first navigation, held by a guard while another page takes the screen:
// when it goes on, it does not mark that page as pending on its own address.
import { Context, Deferred, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

describe("a first navigation a guard holds", () => {
  it("after another page is drawn, never publishes its pending or origin over it", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const gate = yield* Deferred.make<void>()
      const slow = yield* Deferred.make<void>()
      const held = Route.define({
        id: "held",
        guards: [Route.guard(Effect.as(Deferred.await(gate), Context.empty()))],
        load: () => Effect.as(Deferred.await(slow), "held"),
      })
      const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
      const memory = yield* Navigation.makeMemory("https://app.test/held")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/held", route: held }, { path: "/other", route: other }]) }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* router.navigate("/other")
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "other" })
      yield* Deferred.succeed(gate, undefined)
      yield* Effect.sleep("10 millis")
      expect(router.snapshot()).toMatchObject({ screen: { data: "other" }, pending: null, origin: null })
      yield* Deferred.succeed(slow, undefined)
    })).pipe(
      Effect.provide(Store.layer.pipe(Layer.provideMerge(KeyValueStore.layerMemory), Layer.merge(Session.anonymous), Layer.provideMerge(TestClock.layer()))),
    ) as Effect.Effect<void, unknown, never>))
})
