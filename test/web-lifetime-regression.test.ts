// @vitest-environment happy-dom
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { atlasId, ProjectId, type ProjectCard } from "../src/demo/shared/domain/project"
import { catalogView } from "../src/demo/shared/pages/catalog.ui"
import { Route } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { Page, RoutesMismatch, WebRouter } from "../src/router/web"
import { Views } from "../src/router/web/advanced"

it("rejects a typed tree that repeats one route in place of another", () =>
  Effect.runPromise(Effect.gen(function*() {
    const a = Route.define("/a", { id: "a", load: () => Effect.succeed("a") })
    const b = Route.define("/b", { id: "b", load: () => Effect.succeed("b") })
    const ready = () => document.createElement("p")
    const built = yield* Layer.build(WebRouter.layer({
      routes: [a, b],
      pages: [Page.of(a, { views: { ready } }), Page.of(b, { views: { ready } })],
      root: document.createElement("main"),
    }).pipe(Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/b"), storage: "memory" }))))
    const exit = yield* Effect.exit(WebRouter.typed([a, a]).pipe(Effect.provide(built)))
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(RoutesMismatch)
  }).pipe(Effect.scoped)))

it("keeps a fragment frame's subscriptions through Loading → Ready and ends them on unmount", () =>
  Effect.runPromise(Effect.gen(function*() {
    const loaded = yield* Deferred.make<void>()
    const ready = Promise.withResolvers<void>()
    const route = Route.define("/p", {
      id: "page",
      load: () => Deferred.await(loaded),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
    })
    const statuses: Array<string> = []
    const frames: Array<AbortSignal> = []
    const page = Page.of(route, { views: {
      frame: (props) => {
        frames.push(props.signal)
        props.actionState("save", (state) => statuses.push(state._tag))
        const frame = document.createDocumentFragment()
        const slot = document.createElement("div")
        slot.dataset.routerSlot = ""
        frame.append(document.createElement("header"), slot)
        return frame
      },
      ready: () => {
        ready.resolve()
        return document.createElement("p")
      },
    } })
    const scope = yield* Scope.make()
    const built = yield* Layer.buildWithScope(WebRouter.layer({
      routes: [route], pages: [page], root: document.createElement("main"),
    }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory("https://app.test/p") }))), scope)
    const router = yield* WebRouter.typed([route]).pipe(Effect.provide(built))
    expect(router.snapshot().screen._tag).toBe("Loading")
    yield* Deferred.succeed(loaded, undefined)
    yield* Effect.promise(() => ready.promise)
    yield* router.act(route, "save", "/p")
    expect(frames.length).toBe(1)
    expect(frames[0]!.aborted).toBe(false)
    expect(statuses).toEqual(["Idle", "Pending", "Idle"])
    yield* Scope.close(scope, Exit.void)
    expect(frames[0]!.aborted).toBe(true)
  })))

it("abandons an unmounted lazy import and allows a live reader to install its own result", () =>
  Effect.runPromise(Effect.gen(function*() {
    const route = Route.define("/p", { id: "page", load: () => Effect.succeed("p") })
    const first = Promise.withResolvers<Page.View<typeof route>>()
    const second = Promise.withResolvers<Page.View<typeof route>>()
    const started = Promise.withResolvers<void>()
    const table = Views.make<typeof route>({ page: { view: { ready: Page.lazy(() => {
      if (loads++ === 0) {
        started.resolve()
        return first.promise
      }
      return second.promise
    }) } } })
    let loads = 0
    const slot = Option.getOrThrow(table.of("page")).ready
    const owner = yield* Scope.make()
    yield* Effect.forkIn(slot.load, owner)
    yield* Effect.promise(() => started.promise)
    yield* Scope.close(owner, Exit.void)
    const current = yield* Effect.forkChild(slot.load, { startImmediately: true })
    expect(loads).toBe(2)
    const alsoCurrent = yield* Effect.forkChild(slot.load, { startImmediately: true })
    expect(loads).toBe(2)
    yield* Fiber.interrupt(current)
    const obsolete = () => document.createElement("aside")
    first.resolve(obsolete)
    yield* Effect.promise(() => first.promise.then(() => undefined))
    expect(slot.now()).toEqual(Option.none())
    const fresh = () => document.createElement("main")
    second.resolve(fresh)
    expect(yield* Fiber.join(alsoCurrent)).toBe(fresh)
    expect(slot.now()).toEqual(Option.some(fresh))
  })))

it("reconciles catalog membership and row subscriptions across updates", () => {
  const id = Schema.decodeUnknownSync(ProjectId)
  const atlas: ProjectCard = { id: atlasId, title: "Atlas", artwork: "atlas", discipline: "Atlas" }
  const orbita: ProjectCard = { id: id("aaada226-9e99-4df9-9448-c613bdd6b3c9"), title: "Órbita", artwork: "orbita", discipline: "Órbita" }
  const prisma: ProjectCard = { id: id("19da2070-e637-420d-8aa3-92d5c2554914"), title: "Prisma", artwork: "prisma", discipline: "Prisma" }
  const lifetime = new AbortController()
  const signals = new Map<string, AbortSignal>()
  let update!: Parameters<Parameters<typeof catalogView>[0]["onUpdate"]>[0]
  const noop = () => {}
  const host = document.createElement("main")
  host.append(catalogView({
    url: new URL("https://app.test"), signal: lifetime.signal, document, data: [atlas, orbita],
    params: {}, resources: {}, search: {}, dataKey: Store.key("catalog"), navigate: noop,
    linkState: (href, _notify, options) => signals.set(href, options!.until!),
    actionState: noop, submitState: noop, onPage: noop, store: { update: noop, invalidate: noop },
    onUpdate: (notify) => { update = notify },
  }, (project) => "/" + project))
  const row = host.querySelector('[data-project="atlas"]')!
  const titles = () => Array.from(host.querySelectorAll(".project-title"), (n) => n.textContent)
  update({ data: [prisma, { ...atlas, title: "Atlas II" }], resources: {}, search: {} })
  expect(titles()).toEqual(["Prisma", "Atlas II"])
  expect(host.querySelector('[data-project="atlas"]')).toBe(row)
  expect(signals.get("/" + orbita.id)?.aborted).toBe(true)
  expect(signals.get("/" + prisma.id)?.aborted).toBe(false)
  update({ data: [], resources: {}, search: {} })
  expect(host.querySelector(".project-list")!.textContent).toBe("Ningún proyecto coincide.")
  expect(signals.get("/" + prisma.id)?.aborted).toBe(true)
  update({ data: [atlas], resources: {}, search: {} })
  expect(titles()).toEqual(["Atlas"])
  lifetime.abort()
  expect(signals.get("/" + atlas.id)?.aborted).toBe(true)
})
