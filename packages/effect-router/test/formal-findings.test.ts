// What the models in specs/ found, each replayed on the code as the order of
// events its counterexample gives: they pass now that each is fixed.
import { Deferred, Effect, Exit, Fiber, Layer, Schema, Scope, Option } from "effect"
import { KeyValueStore, Persistence } from "effect/persistence"
import { afterEach, expect, it } from "vitest"
import { Route, Router, Session } from "../src"
import { Navigation, Renderer, Store } from "../src/advanced"

const run = <A>(program: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Persistence.Persistence>) =>
  Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(Persistence.layerKvs), Effect.provide(KeyValueStore.layerMemory))))

// specs/DataCache.cfg, ShownNotAhead: Read, Send, Apply, ServerRead, Land, then Answer.
it("a load that lands while a patch is pending does not count the change twice", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const fav = Store.key("favorites", Schema.Number)
  yield* store.read(fav.name, { schema: Schema.Number, staleMillis: 60_000, force: false, load: Effect.succeed(0) })
  const answer = yield* Deferred.make<number>()
  const reader = yield* Effect.forkChild(store.read(fav.name, { schema: Schema.Number, staleMillis: 60_000, force: true, load: Deferred.await(answer) }))
  yield* Effect.yieldNow
  const patch = Option.getOrThrow(yield* store.patch(fav, (n) => n + 1))
  // The revalidation read the server after it applied the change: 1.
  yield* Deferred.succeed(answer, 1)
  expect((yield* Fiber.join(reader)).data).toBe(1)
  expect(Option.getOrNull(store.peek(fav.name))?.data).toBe(1)
  yield* store.keep(fav.name, patch)
  expect(Option.getOrNull(store.peek(fav.name))?.data).toBe(1)
  // Not written: what is shown is stale, and the action's refresh loads it.
  expect(Option.getOrNull(store.peek(fav.name))?.stale).toBe(true)
  expect((yield* store.read(fav.name, { schema: Schema.Number, staleMillis: 60_000, force: true, load: Effect.succeed(1) })).data).toBe(1)
})))

// specs/DataCache_expire.cfg, ExpiredIsLoadedAgain: Read, ServerRead, Apply, expire, Land.
it("a read that joined a load in flight gets a load made after an expire", () => run(Effect.gen(function*() {
  const store = yield* Store.make
  const answer = yield* Deferred.make<string>()
  let loads = 0
  const load = Effect.suspend(() => ++loads === 1 ? Deferred.await(answer) : Effect.succeed("new title"))
  const navigation = yield* Effect.forkChild(store.read("projects", { staleMillis: 60_000, force: false, load }))
  yield* Effect.yieldNow
  yield* store.expire(["projects"])
  yield* Deferred.succeed(answer, "old title")
  expect(yield* Fiber.join(navigation)).toMatchObject({ data: "new title", source: "network" })
  expect(loads).toBe(2)
})))

// specs/ActionRuns.cfg: Start, Start, Interrupt, Finish.
it("an interrupted second run gives the word back to the first, which still runs", () =>
  Effect.runPromise(Effect.gen(function*() {
    const first = yield* Deferred.make<void, string>()
    let calls = 0
    const page = Route.define({
      id: "p",
      load: () => Effect.succeed(0),
      actions: ({ action }) => ({
        save: action({ run: () => (++calls === 1 ? Deferred.await(first) : Effect.never) }),
      }),
    })
    const memory = yield* Navigation.makeMemory("https://app.test/p")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/p", route: page }]) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    const button = { name: "save" }
    const form = () => {
      const data = new FormData()
      data.set("intent", "save")
      return data
    }
    const one = yield* Effect.forkChild(Effect.exit(router.submit("/p", form(), button)))
    yield* Effect.yieldNow
    const two = yield* Effect.forkChild(router.submit("/p", form(), button))
    yield* Effect.yieldNow
    const secondId = router.snapshot().actions["/p#save"]?.id
    yield* Fiber.interrupt(two)
    const firstRun = router.snapshot().actions["/p#save"]
    expect(firstRun?.status).toBe("pending")
    expect(firstRun?.id).toBeLessThan(secondId!)
    expect(router.actionOf(router.snapshot(), button)?.status).toBe("pending")
    yield* Deferred.fail(first, "refused")
    expect(Exit.isFailure(yield* Fiber.join(one))).toBe(true)
    expect(router.snapshot().actions["/p#save"]?.status).toBe("error")
    expect(router.actionOf(router.snapshot(), button)?.status).toBe("error")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Session.anonymous)))))

// specs/Navigations.cfg, RestScreenIsUrl: Back, then a link that fails at its origin.
it("Back interrupted by a link that fails at its origin still draws the URL's screen", () =>
  Effect.runPromise(Effect.gen(function*() {
    const gate = yield* Deferred.make<number>()
    let prevLoads = 0
    class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}
    const prev = Route.define({
      id: "prev",
      key: () => "prev",
      // The work in the Effect, not in the function: the router calls it to learn what it reads.
      load: () => Effect.suspend(() => ++prevLoads === 1 ? Effect.succeed(1) : Deferred.await(gate)),
    })
    const a = Route.define({ id: "a", load: () => Effect.succeed(2) })
    const broken = Route.define({ id: "broken", load: () => Effect.fail(new Broken()) })
    const memory = yield* Navigation.makeMemory("https://app.test/prev")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/prev", route: prev }, { path: "/a", route: a }, { path: "/broken", route: broken }]) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    yield* router.navigate("/a")
    yield* router.store.expire(["prev"])
    yield* router.back
    yield* Effect.promise(() => expect.poll(() => prevLoads).toBe(2))
    expect(Exit.isFailure(yield* Effect.exit(router.navigate("/broken")))).toBe(true)
    expect(router.snapshot().linkFailure?.href).toBe("/broken")
    yield* Deferred.succeed(gate, 1)
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/prev"))
    expect(memory.entries()[memory.index()]).toBe("/prev")
    expect(router.snapshot().screen._tag).toBe("Ready")
    expect(router.snapshot().pending).toBeNull()
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Session.anonymous)))))

// specs/Navigations_claim.cfg: an older navigation's publish waits (its view
// transition), a newer one is drawn meanwhile.
it("an older screen held up in its drawing is never published over a newer one", () =>
  Effect.runPromise(Effect.gen(function*() {
    const held = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
    const a = Route.define({ id: "a", load: () => Effect.succeed(1) })
    const b = Route.define({ id: "b", load: () => Effect.succeed(2) })
    const renderer: Renderer.RendererShape = {
      show: (change, apply) =>
        change.to.href === "/a"
          ? Effect.andThen(Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release)), apply)
          : apply,
      prepare: () => Effect.void,
    }
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/a", route: a }, { path: "/b", route: b }]) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provideService(Renderer.Renderer, renderer),
    )
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const toA = yield* Effect.forkChild(Effect.exit(router.navigate("/a")))
    yield* Deferred.await(held)
    yield* router.navigate("/b")
    yield* Deferred.succeed(release, undefined)
    const exitA = yield* Fiber.join(toA)
    expect(Exit.isFailure(exitA) && exitA.cause.reasons[0]?._tag === "Fail" && exitA.cause.reasons[0].error._tag)
      .toBe("NavigationAborted")
    expect(router.snapshot().screen.href).toBe("/b")
    expect(memory.entries()[memory.index()]).toBe("/b")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Session.anonymous)))))

// specs/Navigations_precommit.cfg: the precommit handler resolved, and another
// navigation aborts this one before the browser commits it. A browser's
// Navigation API, as much of it as the router touches, for this one order.
const globals = globalThis as Record<string, unknown>
afterEach(() => {
  delete globals.window
  delete globals.HTMLElement
})

it("a navigation aborted between its precommit and its commit is answered and lets go of its pending", () =>
  Effect.runPromise(Effect.gen(function*() {
    let entryUrl = "https://app.test/"
    const listeners: Array<(event: unknown) => void> = []
    const intercepted: Array<{ precommitHandler?: () => Promise<void>; handler?: () => Promise<void> }> = []
    const controller = new AbortController()
    const navigation = {
      get currentEntry() {
        return { url: entryUrl, key: "k0", index: 0, getState: () => undefined }
      },
      entries: () => [],
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (type === "navigate") listeners.push(listener)
      },
      removeEventListener: () => undefined,
      updateCurrentEntry: () => undefined,
      navigate: (url: string, options: { info?: unknown }) => {
        const event = {
          canIntercept: true,
          downloadRequest: null,
          destination: { url: new URL(url, entryUrl).href, key: "k1", sameDocument: true, getState: () => undefined },
          info: options.info,
          hashChange: false,
          formData: null,
          navigationType: "push",
          cancelable: true,
          sourceElement: null,
          hasUAVisualTransition: false,
          signal: controller.signal,
          intercept: (handlers: (typeof intercepted)[number]) => intercepted.push(handlers),
          scroll: () => undefined,
          preventDefault: () => undefined,
        }
        for (const listener of listeners) listener(event)
        return { committed: Promise.resolve(), finished: Promise.resolve() }
      },
    }
    globals.HTMLElement = class {}
    globals.window = { navigation, NavigationPrecommitController: class {}, scrollX: 0, scrollY: 0, scrollTo: () => undefined }
    const home = Route.define({ id: "home", load: () => Effect.succeed(0) })
    const a = Route.define({ id: "a", load: () => Effect.succeed(1) })
    const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }, { path: "/a", route: a }]) }).pipe(Effect.provide(Navigation.layerBrowser("native")))
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
    const toA = yield* Effect.forkChild(Effect.exit(router.navigate("/a")))
    yield* Effect.promise(() => expect.poll(() => intercepted.length).toBe(1))
    // The precommit handler resolves: the decision is Commit.
    yield* Effect.promise(() => intercepted[0]!.precommitHandler!())
    expect(router.snapshot().pending?.href).toBe("/a")
    // Aborted before the browser commits: its handler never runs.
    controller.abort()
    const exit = yield* Fiber.join(toA)
    expect(Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail" && exit.cause.reasons[0].error._tag)
      .toBe("NavigationAborted")
    expect(router.snapshot().pending).toBeNull()
    expect(router.snapshot().origin).toBeNull()
    expect(router.snapshot().screen.href).toBe("/")
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(Store.layerMemory, Session.anonymous)))))
