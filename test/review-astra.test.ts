// The eight cases of the Effect 4.2.0 review of 1404368: each one as the app sees it.
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"

const withClock = <A, R>(body: Effect.Effect<A, unknown, R>, layer: Layer.Layer<any>) =>
  Effect.runPromise(Effect.gen(function*() {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    return yield* body
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, layer)), Effect.provide(TestClock.layer())) as Effect.Effect<A, unknown, never>)

describe("a query built from one that must be revalidated at once", () => {
  it("is not reused past it: the next read asks the origin again", async () => {
    const fetches: Array<string> = []
    class Child extends Query.Service<Child>()("test/astra/1/Child", { success: Schema.String }) {
      static readonly layer = this.toLayer((_, { respond }) =>
        Effect.sync(() => {
          fetches.push("child")
          respond(new Headers({ "cache-control": "max-age=0, must-revalidate" }))
          return `child #${fetches.length}`
        })
      )
    }
    class Parent extends Query.Service<Parent>()("test/astra/1/Parent", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.map(Effect.orDie(Child.get({})), (child) => `parent of ${child}`))
    }
    await withClock(Effect.gen(function*() {
      expect(yield* Parent.get({})).toBe("parent of child #1")
      expect(yield* Parent.get({})).toBe("parent of child #2")
      expect(fetches).toEqual(["child", "child"])
    }), Layer.provideMerge(Parent.layer, Child.layer))
  })
})

describe("a session change whose cleanup fails", () => {
  it("still moves to the new session: a later navigation ends, and the new session reads its own store", () =>
    Effect.runPromise(Effect.gen(function*() {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      const signedIn = yield* SubscriptionRef.make("alice")
      const fetches: Array<string> = []
      class Inbox extends Query.Service<Inbox>()("test/astra/2/Inbox", { success: Schema.String, staleTime: "1 minute" }) {
        static readonly layer = this.toLayer(() =>
          Effect.map(SubscriptionRef.get(signedIn), (user) => (fetches.push(user), `inbox of ${user}`))
        )
      }
      const inbox = Route.define("/inbox", {
        id: "inbox",
        // Alice's cleanup fails; Bob's does not.
        guards: [Route.guard(Effect.gen(function*() {
          const user = yield* SubscriptionRef.get(signedIn)
          yield* Effect.addFinalizer(() => Effect.when(Effect.die("cleanup failed"), Effect.succeed(user === "alice")))
          return Context.empty()
        }))],
        load: () => Route.query(Inbox, {}),
      })
      const home = Route.define("/", { id: "home", load: () => Effect.succeed("home") })
      const services = yield* Layer.build(Layer.mergeAll(Inbox.layer, Store.layer, Session.fromRef(signedIn)))
      const memory = yield* Navigation.makeMemory("https://app.test/inbox")
      const router = yield* Router.make({ routes: [inbox, home] }).pipe(
        Effect.provide(services),
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "inbox of alice" })
      yield* SubscriptionRef.set(signedIn, "bob")
      yield* Effect.sleep("20 millis")
      yield* router.navigate("/").pipe(Effect.timeout("1 second"))
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "home" })
      yield* router.navigate("/inbox").pipe(Effect.timeout("1 second"))
      expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", data: "inbox of bob" })
      expect(fetches).toEqual(["alice", "bob"])
    }).pipe(Effect.scoped, Effect.provide(KeyValueStore.layerMemory), Effect.provide(TestClock.layer())) as Effect.Effect<void, unknown, never>))
})
