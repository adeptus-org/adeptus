// Each test replays, on the code, the counterexample a model in specs/ found.
// Each expects what the code does today: it passes while the bug is there.
import { Deferred, Effect, Fiber, Layer, Schema, Scope } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { expect, it } from "vitest"
import { Route, Router } from "../../src/router"
import { Navigation, Store } from "../../src/router/advanced"

const run = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

// DataCache.cfg, ShownNotAhead: Read, Send, Apply, ServerRead, Land.
it("a load that lands while a patch is pending counts the change twice", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const fav = Store.key<number>("favorites")
  yield* store.read(fav, { staleMillis: 60_000, force: false, load: Effect.succeed(0) })
  // A revalidation in flight.
  const answer = yield* Deferred.make<number>()
  const reader = yield* Effect.forkChild(store.read(fav, { staleMillis: 60_000, force: true, load: Deferred.await(answer) }))
  yield* Effect.yieldNow
  // The action: patched, then applied at the server (0 -> 1), its answer not back yet.
  yield* store.patch(fav, 1, (n) => (n as number) + 1)
  // The revalidation read the server after it applied the change.
  yield* Deferred.succeed(answer, 1)
  const got = yield* Fiber.join(reader)
  expect(got.data).toBe(2) // the server has 1
  expect(store.peek(fav, Infinity)?.data).toBe(2)
  // The action's answer: keep writes change(base) = 2 as the value.
  yield* store.keep(fav, 1)
  expect(store.peek(fav, Infinity)?.data).toBe(2)
})))

// DataCache_expire.cfg, ExpiredIsLoadedAgain: Read, ServerRead, (action applied), expire, Land.
it("a read that joined a load in flight draws what it brings, after the key was expired", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const answer = yield* Deferred.make<string>()
  // The navigation to the list: its load is in flight, and has read the old titles.
  const navigation = yield* Effect.forkChild(
    store.read("projects", { staleMillis: 60_000, force: false, load: Deferred.await(answer) }),
  )
  yield* Effect.yieldNow
  // The rename is done: its `invalidates` names the list, which is not on screen yet.
  yield* store.expire(["projects"])
  yield* Deferred.succeed(answer, "old title")
  const got = yield* Fiber.join(navigation)
  // Drawn as fresh from the network: the router revalidates nothing behind it.
  expect(got).toMatchObject({ data: "old title", source: "network" })
})))

// ActionRuns.cfg, SummaryTellsLatestLive: Start, Start, Interrupt (then Finish).
it("an interrupted second run takes the summary of a first one that still runs", () =>
  Effect.runPromise(Effect.gen(function*() {
    const first = yield* Deferred.make<void, string>()
    let calls = 0
    const page = Route.define("/p", {
      id: "p",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({
        save: action({ run: () => (++calls === 1 ? Deferred.await(first) : Effect.never) }),
      }),
    })
    const memory = yield* Navigation.makeMemory("https://app.test/p")
    const router = yield* Router.make({ routes: [page] }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    const one = yield* Effect.forkChild(Effect.exit(router.act(page, "save", "/p")))
    yield* Effect.yieldNow
    const two = yield* Effect.forkChild(router.act(page, "save", "/p"))
    yield* Effect.yieldNow
    expect(router.snapshot().actions["/p#save"]?.status).toBe("pending")
    yield* Fiber.interrupt(two)
    // The first still runs, and the page says nothing of it.
    expect(router.snapshot().actions["/p#save"]).toBeUndefined()
    yield* Deferred.fail(first, "refused")
    yield* Fiber.join(one)
    // Its failure is never told.
    expect(router.snapshot().actions["/p#save"]).toBeUndefined()
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))

// Navigations.cfg, RestScreenIsUrl: Back moves the URL, and the decision that
// would draw it is interrupted by a link that then fails at its origin.
it("Back interrupted by a link that fails at its origin leaves the URL without its screen", () =>
  Effect.runPromise(Effect.gen(function*() {
    const gate = yield* Deferred.make<number>()
    let prevLoads = 0
    class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}
    const prev = Route.define("/prev", {
      id: "prev",
      key: () => "prev",
      load: () => (++prevLoads === 1 ? Effect.succeed(1) : Deferred.await(gate)),
    })
    const a = Route.define("/a", { id: "a", load: () => Effect.succeed(2) })
    const broken = Route.define("/broken", { id: "broken", load: () => Effect.fail(new Broken()) })
    const memory = yield* Navigation.makeMemory("https://app.test/prev")
    const router = yield* Router.make({ routes: [prev, a, broken] }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    yield* router.navigate("/a")
    // What /prev showed is old now: Back has to load it.
    yield* router.store.expire(["prev"])
    yield* router.back
    yield* Effect.promise(() => expect.poll(() => prevLoads).toBe(2))
    expect(memory.index()).toBe(0) // the URL is /prev already
    const failed = yield* Effect.exit(router.navigate("/broken"))
    expect(failed._tag).toBe("Failure")
    yield* Deferred.succeed(gate, 1)
    yield* Effect.sleep(10)
    expect(memory.entries()[memory.index()]).toBe("/prev")
    expect(router.snapshot().screen.href).toBe("/a")
    expect(router.snapshot().pending).toBeNull()
  }).pipe(Effect.scoped, Effect.provide(Store.layerMemory))))
