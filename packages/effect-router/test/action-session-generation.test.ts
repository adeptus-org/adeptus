// A run belongs to the session that sent it. Once saved, its upkeep (what it made old)
// may suspend: the session can change meanwhile, or its caller can let go of it. Neither
// brings the run of the session before into the new one, nor takes a saved run back.
import { Deferred, Effect, Fiber, Layer, Option, Stream, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Navigation, Store } from "../src/advanced"

/** A memory store whose `expire` waits for the test: the save's upkeep, held. */
const heldExpiry = (expiring: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  Layer.effect(Store.Store, Effect.gen(function*() {
    const store = yield* Store.Store
    return {
      ...store,
      expire: (names: ReadonlyArray<string>) =>
        Effect.andThen(Effect.andThen(Deferred.succeed(expiring, undefined), Deferred.await(release)), store.expire(names)),
    }
  })).pipe(Layer.provide(Store.layerMemory))

const accountPage = (identity: SubscriptionRef.SubscriptionRef<string>) =>
  Route.define({
    id: "account",
    load: () => SubscriptionRef.get(identity),
    actions: ({ action }) => ({
      save: action({ run: () => Effect.succeed("saved"), invalidates: () => ["account"] }),
    }),
  })

it("never tells a run saved for the session before in the new one", () =>
  Effect.gen(function*() {
    const expiring = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function*() {
      const identity = yield* SubscriptionRef.make("alice")
      const page = accountPage(identity)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(Effect.provide(Session.fromRef(identity)))
      yield* router.firstScreen
      const sent = yield* Effect.forkChild(router.act(page, "save", "/", { draft: "alice-only" }))
      // Saved: its upkeep is under way when Bob takes Alice's place.
      yield* Deferred.await(expiring)
      yield* SubscriptionRef.set(identity, "bob")
      yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Loading")))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.await(sent)
      // Alice's run is told nowhere in Bob's session: not while his screen loads either.
      expect([router.snapshot().actions, router.snapshot().runs]).toEqual([{}, []])
      yield* Stream.runHead(router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "bob")))
      expect([router.snapshot().actions, router.snapshot().runs]).toEqual([{}, []])
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(heldExpiry(expiring, release), Navigation.layerMemory("https://app.test/"))))
  }).pipe(Effect.runPromise))

it("keeps a saved run done when its caller lets go of it during its upkeep", () =>
  Effect.gen(function*() {
    const expiring = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function*() {
      const identity = yield* SubscriptionRef.make("alice")
      const page = accountPage(identity)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(Effect.provide(Session.fromRef(identity)))
      yield* router.firstScreen
      const sent = yield* Effect.forkChild(router.act(page, "save", "/", { draft: "kept" }))
      yield* Deferred.await(expiring)
      // Interrupted once saved: the interruption waits for the save's upkeep to end.
      const stopping = yield* Effect.forkChild(Fiber.interrupt(sent), { startImmediately: true })
      yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(stopping)
      expect(Option.map(Option.fromNullishOr(router.snapshot().actions["/#save"]), (run) => [run.status, run.input]))
        .toEqual(Option.some(["done", { draft: "kept" }]))
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(heldExpiry(expiring, release), Navigation.layerMemory("https://app.test/"))))
  }).pipe(Effect.runPromise))
