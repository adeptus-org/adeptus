// The session's identity, which the app publishes and the router follows: whose data
// the store holds, what a history entry's snapshot is for, what a render ships.
import { Deferred, Effect, Layer, Schema, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { storeLayer } from "../support/defaults"
import { drawsNothing } from "../support/headless"

/** Who is signed in, as the app's session has it; and the fetches that wait on a gate. */
const world = Effect.gen(function* () {
  const signedIn = yield* SubscriptionRef.make("alice")
  const fetches: Array<string> = []
  const gates = new Map<string, Deferred.Deferred<void>>()
  class Inbox extends Query.Service<Inbox>()("test/session/Inbox", { success: Schema.String, staleTime: "1 minute" }) {
    // Reads who is signed in as it fetches: nothing in its arguments says who.
    static readonly layer = this.toLayer(() =>
      Effect.gen(function* () {
        const user = yield* SubscriptionRef.get(signedIn)
        fetches.push(user)
        const gate = gates.get(user)
        if (gate) yield* Deferred.await(gate)
        return `inbox of ${user}`
      }),
    )
  }
  const inbox = Route.define({ id: "inbox", query: () => Route.query(Inbox, {}), persist: true })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    signedIn,
    fetches,
    gates,
    Inbox,
    routes: Route.tree([
      { path: "/inbox", route: inbox },
      { path: "/", route: home },
    ]),
  }
})

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const shown = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.data : screen._tag
}

/** A document of the app: its history, its store over the storage the test shares, and the session. */
const open = (w: Effect.Success<typeof world>, start: string, state?: unknown) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(
      `https://app.test${start}`,
      state === undefined ? {} : { state, activation: "reload" },
    )
    const services = yield* Layer.build(
      Layer.mergeAll(w.Inbox.layer, storeLayer, Layer.merge(Session.fromRef(w.signedIn), drawsNothing)),
    )
    const router = yield* Router.make({ routes: w.routes }).pipe(
      Effect.provide(services),
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* settle(router)
    return { router, memory }
  })

const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      return yield* body
    }).pipe(Effect.scoped, Effect.provide(KeyValueStore.layerMemory), Effect.provide(TestClock.layer())),
  )

describe("the session's identity", () => {
  it("Bob signed in where Alice was, without a navigation: Alice's late answer is never written nor shown", () =>
    run(
      Effect.gen(function* () {
        const w = yield* world
        const { router } = yield* open(w, "/inbox")
        expect(shown(router)).toBe("inbox of alice")
        // Alice's inbox is loaded again (made old), and her answer is slow to come.
        const late = yield* Deferred.make<void>()
        w.gates.set("alice", late)
        yield* router.store.expire([tagOf("test/session/Inbox")])
        yield* Effect.sleep("5 millis")
        expect(w.fetches).toEqual(["alice", "alice"])
        // Bob signs in, on the same page.
        yield* SubscriptionRef.set(w.signedIn, "bob")
        yield* settle(router)
        expect(shown(router)).toBe("inbox of bob")
        // Alice's answer arrives now: it is never written, nor shown.
        yield* Deferred.succeed(late, undefined)
        yield* Effect.sleep("20 millis")
        expect(shown(router)).toBe("inbox of bob")
      }),
    ))

  it("an inbox on screen for Alice becomes Bob's in place when he signs in", () =>
    run(
      Effect.gen(function* () {
        const w = yield* world
        const { router } = yield* open(w, "/inbox")
        expect(shown(router)).toBe("inbox of alice")
        yield* SubscriptionRef.set(w.signedIn, "bob")
        // At once, nothing of Alice's: the address is loading for Bob.
        yield* Effect.yieldNow
        expect(shown(router)).not.toBe("inbox of alice")
        yield* settle(router)
        expect(shown(router)).toBe("inbox of bob")
        // Back to the inbox after another page: Bob's, from his store.
        yield* router.navigate("/")
        yield* router.back
        yield* settle(router)
        expect(shown(router)).toBe("inbox of bob")
      }),
    ))

  it("F5 for Bob drops the entry's snapshot taken for Alice, and her storage", () =>
    run(
      Effect.gen(function* () {
        const w = yield* world
        const first = yield* open(w, "/inbox")
        const kept = first.memory.backend.currentState()
        expect(shown(first.router)).toBe("inbox of alice")
        yield* SubscriptionRef.set(w.signedIn, "bob")
        const fetched = w.fetches.length
        const reloaded = yield* open(w, "/inbox", kept)
        expect(reloaded.router.snapshot().source).toBe("network")
        expect(shown(reloaded.router)).toBe("inbox of bob")
        expect(w.fetches.length).toBeGreaterThan(fetched)
      }),
    ))
})
