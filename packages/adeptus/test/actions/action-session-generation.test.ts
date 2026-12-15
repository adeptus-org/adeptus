// A run belongs to the session that sent it. Once saved, its upkeep (what it made old)
// may suspend: the session can change meanwhile, or its caller can let go of it. Neither
// brings the run of the session before into the new one, nor takes a saved run back.
import { Deferred, Effect, Fiber, Layer, Option, Stream, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemoryWith } from "../support/caches"
import { RunId } from "../../src/core/Ids"
import * as Runs from "../../src/core/router/actions/Runs"
import * as Screens from "../../src/core/router/screen/Screens"
import * as ScreenNames from "../../src/core/router/screen/ScreenNames"
import * as Generations from "../../src/core/router/session/Generations"
import { drawsNothing } from "../support/headless"

/** A memory store whose `expire` waits for the test: the save's upkeep, held. */
const heldExpiry = (expiring: Deferred.Deferred<void>, release: Deferred.Deferred<void>) =>
  layerMemoryWith((cache) => ({
    ...cache,
    expire: (names: ReadonlyArray<string>) =>
      Effect.andThen(
        Effect.andThen(Deferred.succeed(expiring, undefined), Deferred.await(release)),
        cache.expire(names),
      ),
  }))

const accountTag = Query.tag("account")

const accountPage = (identity: SubscriptionRef.SubscriptionRef<string>) =>
  Route.define({
    id: "account",
    tags: () => [accountTag],
    load: () => SubscriptionRef.get(identity),
    actions: ({ action }) => ({
      save: action({ run: () => Effect.succeed("saved"), invalidates: () => [accountTag] }),
    }),
  })

it("discards a deferred publication before it changes either run index", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const screens = yield* Screens.make(new URL("https://app.test/"), Option.none()).pipe(
          Effect.provide(ScreenNames.layer),
        )
        const before = screens.now()
        const waiting = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        // The runs read the screen from its service: here one whose publications wait.
        const runs = yield* Runs.make().pipe(
          Effect.provideService(Screens.ScreenState, {
            ...screens,
            publishWith: (change) =>
              Effect.andThen(
                Deferred.succeed(waiting, undefined),
                Effect.andThen(Deferred.await(resume), screens.publishWith(change)),
              ),
          }),
          Effect.provide(Generations.layer("")),
        )
        let current = true
        const sender = runs.ofSession(() => current)
        const button = {}
        const source = Option.some(button)
        const key = "/#save"
        const sent = yield* Effect.forkChild(
          sender.tell(key, source, {
            id: RunId.make(1),
            routeId: "page",
            source: button,
            intent: "save",
            href: "/",
            status: "pending",
            input: {},
            error: null,
          }),
        )
        yield* Deferred.await(waiting)
        current = false
        yield* Deferred.succeed(resume, undefined)
        yield* Fiber.join(sent)
        expect(screens.now()).toBe(before)

        // If either index kept the discarded run, removing another id would reveal it.
        yield* runs.ofSession(() => true).untell(key, source, RunId.make(2))
        expect(screens.now()).toBe(before)
      }),
    ),
  ))

it("never tells a run saved for the session before in the new one", () =>
  Effect.gen(function* () {
    const expiring = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const identity = yield* SubscriptionRef.make("alice")
      const page = accountPage(identity)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provide(Layer.merge(Session.fromRef(identity), drawsNothing)),
      )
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
      yield* Stream.runHead(
        router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "bob")),
      )
      expect([router.snapshot().actions, router.snapshot().runs]).toEqual([{}, []])
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(heldExpiry(expiring, release), Navigation.layerMemory("https://app.test/"))),
    )
  }).pipe(Effect.runPromise))

it("keeps a saved run done when its caller lets go of it during its upkeep", () =>
  Effect.gen(function* () {
    const expiring = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    yield* Effect.gen(function* () {
      const identity = yield* SubscriptionRef.make("alice")
      const page = accountPage(identity)
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provide(Layer.merge(Session.fromRef(identity), drawsNothing)),
      )
      yield* router.firstScreen
      const sent = yield* Effect.forkChild(router.act(page, "save", "/", { draft: "kept" }))
      yield* Deferred.await(expiring)
      // Interrupted once saved: the interruption waits for the save's upkeep to end.
      const stopping = yield* Effect.forkChild(Fiber.interrupt(sent), { startImmediately: true })
      yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(stopping)
      expect(
        Option.map(Option.fromNullishOr(router.snapshot().actions["/#save"]), (run) => [run.status, run.input]),
      ).toEqual(Option.some(["done", { draft: "kept" }]))
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(heldExpiry(expiring, release), Navigation.layerMemory("https://app.test/"))),
    )
  }).pipe(Effect.runPromise))
