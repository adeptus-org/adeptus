// A session that changes while the router is being built: the router follows the
// identity the app has now, with no further change needed to tell it.
import { Deferred, Effect, Fiber, Layer, PubSub, Ref, Schema, Stream } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { storeLayer } from "../support/defaults"
import { drawsNothing, type Drawing } from "../support/headless"

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Drawing>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      return yield* body
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(KeyValueStore.layerMemory, drawsNothing)),
      Effect.provide(TestClock.layer()),
    ),
  )

describe("a session that changes as the router starts", () => {
  it("Bob signs in right after the router read Alice, before it listens: the screen ends up Bob's", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* Ref.make("alice")
        // Changes only from when one listens: what is published before that is heard by nobody.
        const published = yield* PubSub.unbounded<string>()
        const reads = yield* Ref.make(0)
        const session = Layer.succeed(Session.SessionIdentity, {
          current: Effect.gen(function* () {
            const who = yield* Ref.get(signedIn)
            // The first read is the router's own, as it is built: Bob signs in just after it.
            if ((yield* Ref.getAndUpdate(reads, (n) => n + 1)) === 0) {
              yield* Ref.set(signedIn, "bob")
              yield* PubSub.publish(published, "bob")
            }
            return who
          }),
          changes: Stream.fromPubSub(published),
        })
        class Inbox extends Query.Service<Inbox>()("test/session-startup/Inbox", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() => Effect.map(Ref.get(signedIn), (user) => `inbox of ${user}`))
        }
        const inbox = Route.define({ id: "inbox", query: () => Route.query(Inbox, {}), persist: true })
        const memory = yield* Navigation.makeMemory("https://app.test/inbox")
        const services = yield* Layer.build(Layer.mergeAll(Inbox.layer, storeLayer, session))
        const router = yield* Router.make({ routes: Route.tree([{ path: "/inbox", route: inbox }]) }).pipe(
          Effect.provide(services),
          Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        )
        yield* settle(router)
        yield* Effect.sleep("20 millis")
        yield* settle(router)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" ? screen.data : screen._tag).toBe("inbox of bob")
        // What the router keeps in the entry is written for the session there is now.
        expect(memory.backend.currentState()).toMatchObject({ adeptus: { identity: "bob" } })
      }),
    ))

  it("a read of the identity that ends after a change heard meanwhile never takes the router back to it", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* Ref.make("alice")
        const published = yield* PubSub.unbounded<string>()
        const reads = yield* Ref.make(0)
        const reading = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void>()
        const session = Layer.succeed(Session.SessionIdentity, {
          current: Effect.gen(function* () {
            const who = yield* Ref.get(signedIn)
            // The router reads again as it starts listening: that read takes its time,
            // and answers with who was signed in when it began.
            if ((yield* Ref.getAndUpdate(reads, (n) => n + 1)) === 1) {
              yield* Deferred.succeed(reading, undefined)
              yield* Deferred.await(answer)
            }
            return who
          }),
          changes: Stream.fromPubSub(published),
        })
        class Inbox extends Query.Service<Inbox>()("test/session-startup/SlowRead", {
          success: Schema.String,
          staleTime: "1 minute",
        }) {
          static readonly layer = this.toLayer(() => Effect.map(Ref.get(signedIn), (user) => `inbox of ${user}`))
        }
        const inbox = Route.define({ id: "inbox", query: () => Route.query(Inbox, {}), persist: true })
        const memory = yield* Navigation.makeMemory("https://app.test/inbox")
        const services = yield* Layer.build(Layer.mergeAll(Inbox.layer, storeLayer, session))
        const making = yield* Effect.forkChild(
          Router.make({ routes: Route.tree([{ path: "/inbox", route: inbox }]) }).pipe(
            Effect.provide(services),
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          ),
        )
        yield* Deferred.await(reading)
        // Carol signs in while that read is under way, and the change is told.
        yield* Ref.set(signedIn, "carol")
        yield* PubSub.publish(published, "carol")
        yield* Effect.sleep("20 millis")
        yield* Deferred.succeed(answer, undefined)
        const router = yield* Fiber.join(making)
        yield* settle(router)
        yield* Effect.sleep("20 millis")
        yield* settle(router)
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" ? screen.data : screen._tag).toBe("inbox of carol")
        expect(memory.backend.currentState()).toMatchObject({ adeptus: { identity: "carol" } })
      }),
    ))
})
