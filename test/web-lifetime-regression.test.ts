// @vitest-environment happy-dom
import { Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { catalogView } from "../src/demo/app/catalog/catalog.view"
import { catalog } from "../src/demo/app/catalog/routes"
import { renderer as templateRenderer } from "../src/router/renderer/template"
import { atlasId, ProjectId, type ProjectCard } from "../src/demo/app/projects/domain"
import { app } from "../src/demo/app/app"
import { project } from "../src/demo/app/projects/routes"
import { Route, Session } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { Page, WebRouter } from "../src/router/web"
import type { ViewTools } from "../src/router/web"
import { Views } from "../src/router/web/advanced"
import { routerOf } from "./support/router"

it("refuses a tree that mounts one route twice, and reads the router only by its own tree", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const a = Route.define({ id: "a", load: () => Effect.succeed("a") })
    const b = Route.define({ id: "b", load: () => Effect.succeed("b") })
    const ready = () => document.createElement("p")
    const site = WebRouter.define({ router: routerOf([{ path: "/a", route: a }, { path: "/b", route: b }]), pages: {
      a: { views: { ready } },
      b: { views: { ready } },
    } })
    const built = yield* Layer.build(WebRouter.layer(site, { root: document.createElement("main") }).pipe(Layer.provide(WebRouter.platform({ navigation: Navigation.layerMemory("https://app.test/b"), storage: "memory" }))))
    // The same route twice is no tree: a link to it could not say where.
    expect(() => WebRouter.define({ router: routerOf([{ path: "/a", route: a }, { path: "/c", route: a }]), pages: { a: { views: { ready } } } }))
      .toThrow(expect.objectContaining({ _tag: "InvalidTree", repeated: ["a"] }))
    // The same routes under another router: another service, not in this mount.
    const another = WebRouter.define({ router: routerOf([{ path: "/a", route: a }, { path: "/b", route: b }]), pages: { a: { views: { ready } }, b: { views: { ready } } } })
    expect(Option.isNone(Context.getOption(built, another.router))).toBe(true)
    expect(Option.isSome(Context.getOption(built, site.router))).toBe(true)
  }).pipe(Effect.scoped), Session.anonymous)))

it("keeps a fragment frame's subscriptions through Loading → Ready and ends them on unmount", () =>
  Effect.runPromise(Effect.provide(Effect.gen(function*() {
    const loaded = yield* Deferred.make<void>()
    const ready = Promise.withResolvers<void>()
    const route = Route.define({
      id: "page",
      load: () => Deferred.await(loaded),
      actions: ({ action }) => ({ save: action({ run: () => Effect.void }) }),
    })
    const statuses: Array<string> = []
    const frames: Array<AbortSignal> = []
    const site = WebRouter.define({ router: routerOf([{ path: "/p", route: route }]), pages: { page: { views: {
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
    } } } })
    const scope = yield* Scope.make()
    const built = yield* Layer.buildWithScope(WebRouter.layer(site, { root: document.createElement("main") }).pipe(Layer.provide(WebRouter.platform({ storage: "memory", navigation: Navigation.layerMemory("https://app.test/p") }))), scope)
    const router = yield* site.router.pipe(Effect.provide(built))
    expect(router.snapshot().screen._tag).toBe("Loading")
    yield* Deferred.succeed(loaded, undefined)
    yield* Effect.promise(() => ready.promise)
    yield* router.act(route, "save", "/p")
    expect(frames.length).toBe(1)
    expect(frames[0]!.aborted).toBe(false)
    expect(statuses).toEqual(["Idle", "Pending", "Idle"])
    yield* Scope.close(scope, Exit.void)
    expect(frames[0]!.aborted).toBe(true)
  }), Session.anonymous)))

it("abandons an unmounted lazy import and allows a live reader to install its own result", () =>
  Effect.runPromise(Effect.gen(function*() {
    const route = Route.define({ id: "page", load: () => Effect.succeed("p") })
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
    // The module's function arrives as a view of the DOM family, drawing with it.
    expect(yield* Fiber.join(alsoCurrent)).toEqual({ _tag: "DomView", draw: fresh })
    expect(slot.now()).toEqual(Option.some({ _tag: "DomView", draw: fresh }))
  })))

it("reconciles catalog membership and row subscriptions across updates", () => {
  const id = Schema.decodeUnknownSync(ProjectId)
  const atlas: ProjectCard = { id: atlasId, title: "Atlas", artwork: "atlas", discipline: "Atlas" }
  const orbita: ProjectCard = { id: id("aaada226-9e99-4df9-9448-c613bdd6b3c9"), title: "Órbita", artwork: "orbita", discipline: "Órbita" }
  const prisma: ProjectCard = { id: id("19da2070-e637-420d-8aa3-92d5c2554914"), title: "Prisma", artwork: "prisma", discipline: "Prisma" }
  const lifetime = new AbortController()
  const signals = new Map<string, AbortSignal>()
  let update!: Parameters<Page.Props<typeof catalog, "ready">["onUpdate"]>[0]
  const noop = () => {}
  const host = document.createElement("main")
  host.append(templateRenderer.mount(catalogView, {
    url: new URL("https://app.test"), signal: lifetime.signal, document, data: [atlas, orbita],
    params: {}, resources: {}, search: {}, dataKey: Store.key<ReadonlyArray<ProjectCard>>("catalog"), navigate: noop,
    // The demo app's own links: the view draws them where it mounts its routes.
    href: app.href as ViewTools["href"],
    linkState: (href, _notify, options) => signals.set(href, options!.until!),
    actionState: noop, submitState: noop, onPage: noop, store: { update: noop, invalidate: noop },
    onUpdate: (notify) => { update = notify },
  }, Option.none()))
  const row = host.querySelector('[data-project="atlas"]')!
  const titles = () => Array.from(host.querySelectorAll(".project-title"), (n) => n.textContent)
  update({ data: [prisma, { ...atlas, title: "Atlas II" }], resources: {}, search: {} })
  expect(titles()).toEqual(["Prisma", "Atlas II"])
  expect(host.querySelector('[data-project="atlas"]')).toBe(row)
  expect(signals.get(app.href(project, { id: orbita.id }))?.aborted).toBe(true)
  expect(signals.get(app.href(project, { id: prisma.id }))?.aborted).toBe(false)
  update({ data: [], resources: {}, search: {} })
  expect(host.querySelector(".project-list")!.textContent).toBe("Ningún proyecto coincide.")
  expect(signals.get(app.href(project, { id: prisma.id }))?.aborted).toBe(true)
  update({ data: [atlas], resources: {}, search: {} })
  expect(titles()).toEqual(["Atlas"])
  lifetime.abort()
  expect(signals.get(app.href(project, { id: atlas.id }))?.aborted).toBe(true)
})
