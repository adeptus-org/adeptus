// When a value that depends on another starts: a layout that reads the viewer (slow),
// a page that reads the project (fast), and the project's owner, read from what the
// project says. Measured on the test's clock, in the client and on the server.
import { Clock, Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { parseHTML } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import type { AnyRoute, RouterService } from "../../src"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

class NoOwner extends Schema.TaggedError<NoOwner>()("NoOwner", { id: Schema.String }) {}

function app(options: { readonly ownerFails?: boolean } = {}) {
  /** When each fetch started and ended, on the test's clock. */
  const log: Array<string> = []
  const at = (what: string) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sync(() => log.push(`${what}@${now}`)))
  const timed = <A>(name: string, millis: number, value: A) =>
    Effect.andThen(at(`${name}:start`), Effect.as(Effect.andThen(Effect.sleep(millis), at(`${name}:end`)), value))

  // Fakes, not HTTP: each says how long it is fresh.
  class Viewer extends Query.Service<Viewer>()("test/graph/Viewer", {
    success: Schema.Struct({ name: Schema.String }),
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(() => timed("viewer", 800, { name: "ana" }))
  }
  class ProjectById extends Query.Service<ProjectById>()("test/graph/ProjectById", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, ownerId: Schema.String }),
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ id }) => timed("project", 50, { id, ownerId: `owner-of-${id}` }))
  }
  class OwnerOf extends Query.Service<OwnerOf>()("test/graph/OwnerOf", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, name: Schema.String }),
    error: NoOwner,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ id }) =>
      options.ownerFails
        ? Effect.andThen(timed("owner", 100, null), Effect.fail(new NoOwner({ id })))
        : timed("owner", 100, { id, name: `name of ${id}` }),
    )
  }

  const params = Schema.Struct({ id: Schema.String })
  // (1) The owner as a resource of the page: it does not hold the commit.
  const deferred = Route.define({
    id: "deferred",
    params,
    query: ({ params }) => Route.query(ProjectById, { id: params.id }),
    resources: ({ data }) => ({ owner: Route.query(OwnerOf, { id: data.ownerId }) }),
  })
  // (2) The owner as part of the page's data: the commit waits for it.
  const critical = Route.define({
    id: "critical",
    params,
    load: ({ params }) =>
      Effect.gen(function* () {
        const project = yield* ProjectById.get({ id: params.id })
        const owner = yield* OwnerOf.get({ id: project.ownerId })
        return { project, owner }
      }),
  })
  const layout = Route.define({ id: "layout", params, query: () => Route.query(Viewer, {}) })
  const criticalLayout = Route.define({ id: "critical-layout", params, query: () => Route.query(Viewer, {}) })
  // A layout's resource: the layout reads the project (fast), its page the viewer (slow).
  const viewerPage = Route.define({ id: "viewer-page", params, query: () => Route.query(Viewer, {}) })
  const projectLayout = Route.define({
    id: "project-layout",
    params,
    query: ({ params }) => Route.query(ProjectById, { id: params.id }),
    resources: ({ data }) => ({ owner: Route.query(OwnerOf, { id: data.ownerId }) }),
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  const routes = [
    { path: "/", route: home },
    { path: "/p/:id", layout: layout, index: deferred },
    { path: "/c/:id", layout: criticalLayout, index: critical },
    { path: "/l/:id", layout: projectLayout, index: viewerPage },
  ] as const
  const services = Layer.mergeAll(Viewer.layer, ProjectById.layer, OwnerOf.layer)

  const text = (document: Document, value: string) => document.createTextNode(value)
  const app = WebRouter.define({
    router: routerOf(routes),
    pages: {
      home: { views: { ready: (props) => text(props.document, props.data) } },
      layout: {
        views: {
          ready: (props) => {
            const outlet = props.document.createElement("section")
            outlet.dataset.routerOutlet = ""
            return outlet
          },
        },
      },
      deferred: { views: { ready: (props) => text(props.document, props.data.id) } },
      "critical-layout": { views: { ready: (props) => props.document.createElement("section") } },
      critical: { views: { ready: (props) => text(props.document, props.data.owner.name) } },
      "project-layout": { views: { ready: (props) => props.document.createElement("section") } },
      "viewer-page": { views: { ready: (props) => text(props.document, props.data.name) } },
    },
  })
  return { log, routes, services, app }
}

/** The millisecond of the first line of the log that names it, or null. */
const when = (log: ReadonlyArray<string>, what: string) => {
  const line = log.find((one) => one.startsWith(`${what}@`))
  return line === undefined ? null : Number(line.slice(what.length + 1))
}

const ownerOf = (router: RouterService<AnyRoute>): string | null => {
  const screen = router.snapshot().screen
  const resources: Readonly<Record<string, { readonly _tag: string }>> = screen._tag === "Ready" ? screen.resources : {}
  return resources.owner?._tag ?? null
}

/** A client navigating from `/` to `href`: when the screen commits, and the log. */
const navigateTo = (
  href: string,
  options: {
    readonly ownerFails?: boolean
    readonly then?: (router: RouterService<AnyRoute>) => Effect.Effect<void, unknown>
  } = {},
) => {
  const a = app(options)
  return Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    const memory = yield* Navigation.makeMemory("https://app.test/")
    const router = yield* Router.make({ routes: a.app.tree }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      Effect.provide(yield* Layer.build(a.services)),
    )
    yield* router.firstScreen
    yield* router.navigate(href)
    const done = yield* Clock.currentTimeMillis
    const shownWhenCommitted = ownerOf(router)
    // Whatever the screen still waits for, arrived.
    yield* Effect.sleep("1 second")
    // Counted from when the navigation's first load started (a turn after it was asked).
    const start = a.log.length ? Number(a.log[0]!.split("@")[1]) : done
    const committed = done - start
    const relative = a.log.map((line) => {
      const [what, time] = line.split("@")
      return `${what}@${Number(time) - start}`
    })
    const resources: Readonly<Record<string, unknown>> = ((screen) =>
      screen._tag === "Ready" ? screen.resources : {})(router.snapshot().screen)
    const layoutResources = ((screen) =>
      screen._tag === "Ready" ? screen.layouts.map((layout) => layout.resources) : [])(router.snapshot().screen)
    if (options.then) yield* Effect.orDie(options.then(router))
    return {
      committed,
      log: relative,
      owner: ownerOf(router),
      shownWhenCommitted,
      resources,
      layoutResources,
      raw: a.log,
    }
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
}

/** A server answering `href`: when each chunk of its body went out, and the log. */
const serve = (href: string) => {
  const a = app()
  const handle = served(
    ServerRouter.handler(a.app, { cache: memoryCache }),
    DocumentShell.layerDom({
      template: `<!doctype html><html><body><main id="view"></main></body></html>`,
      parse: (html) => parseHTML(html),
    }),
  )
  return Effect.gen(function* () {
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
    // The services live as long as the body is read: a late resource loads after the handler answers.
    const response = yield* handle(new Request(`https://app.test${href}`)).pipe(
      Effect.provide(yield* Layer.build(a.services)),
    )
    const answered = yield* Clock.currentTimeMillis
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const chunks: Array<{ at: number; text: string }> = []
    for (
      let chunk = yield* Effect.promise(() => reader.read());
      !chunk.done;
      chunk = yield* Effect.promise(() => reader.read())
    ) {
      chunks.push({ at: yield* Clock.currentTimeMillis, text: decoder.decode(chunk.value) })
    }
    return { answered, chunks, log: a.log }
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
}

// A ticker drives the TestClock a millisecond at a time: CPU work a loaded machine stretches.
describe("a value read from another: when it starts", { timeout: 30_000 }, () => {
  it.effect("(1) a resource of the page starts as soon as the page's data is here, not when the screen commits", () =>
    Effect.gen(function* () {
      const { committed, log, owner } = yield* navigateTo("/p/1")
      console.log("client (1)", { committed, log })
      // The viewer holds the commit; the project is here at 50.
      expect(when(log, "viewer:start")).toBe(0)
      expect(when(log, "project:end")).toBe(50)
      expect(committed).toBe(800)
      // The owner starts with the project, beside the viewer: here when the screen commits.
      expect(when(log, "owner:start")).toBe(50)
      expect(when(log, "owner:end")).toBe(150)
      expect(owner).toBe("Ready")
    }),
  )

  it.effect("(2) a value the page's data needs is read in its load, beside the layout's: no cascade but its own", () =>
    Effect.gen(function* () {
      const { committed, log } = yield* navigateTo("/c/1")
      console.log("client (2)", { committed, log })
      expect(when(log, "owner:start")).toBe(50)
      expect(when(log, "owner:end")).toBe(150)
      expect(committed).toBe(800)
    }),
  )

  it.effect(
    "(1) on the server: the owner starts with the project, and is shipped with the first screen if it is here",
    () =>
      Effect.gen(function* () {
        const { answered, chunks, log } = yield* serve("/p/1")
        console.log("server (1)", {
          answered,
          chunks: chunks.map((chunk) => ({
            at: chunk.at,
            late: chunk.text.includes("data-router-late"),
            length: chunk.text.length,
          })),
          log,
        })
        expect(when(log, "owner:start")).toBe(50)
        // Here before the first screen was: in its entries, nothing left to stream.
        expect(chunks.length).toBe(1)
        expect(chunks[0]!.at).toBe(800)
        expect(chunks[0]!.text).toContain("test/graph/OwnerOf")
      }),
  )

  it.effect("(1) the owner here before the screen commits: drawn Ready with it, and fetched once", () =>
    Effect.gen(function* () {
      const { owner, shownWhenCommitted, log } = yield* navigateTo("/p/1")
      expect(shownWhenCommitted).toBe("Ready")
      expect(owner).toBe("Ready")
      expect(log.filter((line) => line.startsWith("owner:start"))).toHaveLength(1)
    }),
  )

  it.effect("(1) an owner that fails before the screen commits arrives as its failure, with no second fetch", () =>
    Effect.gen(function* () {
      const { resources, log } = yield* navigateTo("/p/1", { ownerFails: true })
      expect(resources.owner).toMatchObject({
        _tag: "Failed",
        error: { _tag: "LoadFailed", error: { _tag: "NoOwner", id: "owner-of-1" } },
      })
      expect(log.filter((line) => line.startsWith("owner:start"))).toHaveLength(1)
    }),
  )

  it.effect("a layout's resource starts as soon as the layout's data is here, beside a slower page", () =>
    Effect.gen(function* () {
      const { committed, log, layoutResources } = yield* navigateTo("/l/1")
      expect(committed).toBe(800)
      expect(when(log, "owner:start")).toBe(50)
      expect(layoutResources).toMatchObject([{ owner: { _tag: "Ready" } }])
    }),
  )

  it.effect(
    "a navigation left before it commits: its resource's load ends in the store, and the next visit finds it",
    () =>
      Effect.gen(function* () {
        const { raw } = yield* navigateTo("/", {
          then: (router) =>
            Effect.gen(function* () {
              // To the project, and away once the owner started, before the viewer (800) is here.
              const going = yield* Effect.forkChild(Effect.exit(router.navigate("/p/1")))
              yield* Effect.sleep("100 millis")
              yield* router.navigate("/c/2")
              yield* Effect.exit(Fiber.join(going))
              expect(router.snapshot().screen.routeId).toBe("critical")
              // Back to the project: its owner is in the store, drawn with the screen.
              yield* router.navigate("/p/1")
              expect(ownerOf(router)).toBe("Ready")
            }),
        })
        // One owner for each project: the first project's owner was never fetched again.
        expect(raw.filter((line) => line.startsWith("owner:start"))).toHaveLength(2)
      }),
  )
})
