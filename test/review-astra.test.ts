// The eight cases of the Effect 4.2.0 review of 1404368: each one as the app sees it.
import { Context, Deferred, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { parseHTML } from "linkedom"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { ServerRouter } from "../src/router/server"
import { Page } from "../src/router/web"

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

describe("a streamed resource that is interrupted on its own", () => {
  it("is left to the client: its sibling and the end of the document still arrive", async () => {
    const gate = Effect.runSync(Deferred.make<void>())
    class Broken extends Query.Service<Broken>()("test/astra/3/Broken", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.andThen(Deferred.await(gate), Effect.interrupt))
    }
    class Sound extends Query.Service<Sound>()("test/astra/3/Sound", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.andThen(Effect.andThen(Deferred.await(gate), Effect.sleep("5 millis")), Effect.succeed("sound")))
    }
    class Shell extends Query.Service<Shell>()("test/astra/3/Shell", { success: Schema.String, staleTime: "1 minute" }) {
      static readonly layer = this.toLayer(() => Effect.succeed("page"))
    }
    const page = Route.define("/", {
      id: "page",
      load: () => Route.query(Shell, {}),
      resources: () => ({ broken: Route.query(Broken, {}), sound: Route.query(Sound, {}) }),
    })
    const handle = ServerRouter.handler({
      routes: [page],
      pages: [Page.of(page, { views: { ready: (props) => props.document.createTextNode(props.data) } })],
      template: `<!doctype html><html><body><main id="view"></main></body></html>`,
      dom: (html) => parseHTML(html),
    })
    const response = await Effect.runPromise(handle(new Request("https://app.test/")).pipe(Effect.provide(Layer.mergeAll(Shell.layer, Broken.layer, Sound.layer))))
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const first = await reader.read()
    expect(decoder.decode(first.value)).toContain("page")
    Effect.runSync(Deferred.succeed(gate, undefined))
    let rest = ""
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value)
    expect(rest).toContain("data-router-late")
    expect(rest).toContain("sound")
    expect(rest).toMatch(/<\/body><\/html>$/)
  })
})
