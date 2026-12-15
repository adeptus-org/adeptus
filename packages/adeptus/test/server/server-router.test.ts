// The first screen rendered on a server, and drawn by the client from what it shipped.
import { Effect, Layer, Schema } from "effect"
import { parseHTML, payloadText } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const Project = Schema.Struct({ id: Schema.String, title: Schema.String })
class Missing extends Schema.TaggedError<Missing>()("Missing", {}) {}

const fetches: Array<string> = []
class ProjectById extends Query.Service<ProjectById>()("test/server/ProjectById", {
  args: { id: Schema.String },
  success: Project,
  error: Missing,
  staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.suspend(() => {
      fetches.push(id)
      return id === "404" ? Effect.fail(new Missing()) : Effect.succeed({ id, title: `Project ${id} <b>&</b>` })
    }),
  )
}

const params = Schema.Struct({ id: Schema.String })
const detail = Route.define({
  id: "detail",
  params,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  onLoadError: () => "destination",
})
const layout = Route.define({
  id: "layout",
  params,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  onLoadError: () => "destination",
})
// A loader of its own, not a query's: the server never runs it.
let homeLoads = 0
const home = Route.define({ id: "home", load: () => Effect.sync(() => (homeLoads++, "home")) })
const routes = [
  { path: "/", route: home },
  { path: "/projects/:id", layout, index: detail },
] as const

// Each view draws with the document it is handed: the request's own on the server.
const element = (document: Document, tag: string, text: string) => {
  const made = document.createElement(tag)
  made.textContent = text
  return made
}
const app = WebRouter.define({
  router: routerOf(routes),
  pages: {
    home: { views: { ready: (props) => element(props.document, "p", props.data) } },
    layout: {
      views: {
        ready: (props) => {
          const shell = element(props.document, "header", props.data.title)
          const outlet = props.document.createElement("section")
          outlet.dataset.routerOutlet = ""
          const fragment = props.document.createDocumentFragment()
          fragment.append(shell, outlet)
          return fragment
        },
      },
    },
    detail: { views: { ready: (props) => element(props.document, "h1", props.data.title) } },
  },
})

const template = `<!doctype html><html><head><title>t</title></head><body><main id="view"></main></body></html>`
const handle = served(
  ServerRouter.handler(app, { cache: memoryCache }),
  DocumentShell.layerDom({ template: template, parse: (html) => parseHTML(html) }),
)

const render = (path: string) =>
  Effect.gen(function* () {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(
      Effect.provide(Layer.merge(ProjectById.layer, headless)),
    )
    const html = yield* Effect.promise(() => response.text())
    const raw = payloadText(html)
    const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw)
    return {
      status: response.status,
      html,
      view: html.slice(html.indexOf("<main"), html.indexOf("</main>")),
      payload,
    }
  })

describe("ServerRouter.handler", () => {
  it.effect("renders a screen read from queries into the template, with the cache's entries", () =>
    Effect.gen(function* () {
      fetches.length = 0
      const { payload, status, view } = yield* render("/projects/1")
      expect(status).toBe(200)
      // The layout and the page, drawn by the client's views, sharing one fetch.
      expect(view).toContain("<header>Project 1 &lt;b&gt;&amp;&lt;/b&gt;</header>")
      expect(view).toContain("<h1>Project 1 &lt;b&gt;&amp;&lt;/b&gt;</h1>")
      expect(fetches).toEqual(["1"])
      expect(payload).toMatchObject({ href: "/projects/1", screen: "Ready", routeId: "detail", rendered: true })
      // Only what the screen reads: the layout and the page share one entry.
      expect(payload.entries).toEqual([
        {
          key: 'query:test/server/ProjectById:{"id":"1"}',
          query: "test/server/ProjectById",
          // Fresh for the query's 20 seconds, from the server's clock as it answered.
          lifetime: { freshFor: expect.any(Number), usableFor: null },
          result: { _tag: "Success", value: { id: "1", title: "Project 1 <b>&</b>" } },
        },
      ])
    }),
  )

  it.effect("keeps the payload safe inside its script", () =>
    Effect.gen(function* () {
      const { html } = yield* render("/projects/x")
      const script = payloadText(html)
      expect(script).not.toContain("<b>")
      expect(script).toContain("\\u003c")
    }),
  )

  it.effect("leaves to the client a screen whose data is not a query's, and says each status", () =>
    Effect.gen(function* () {
      const homePage = yield* render("/")
      expect(homePage).toMatchObject({ status: 200, payload: { screen: "Loading", rendered: false } })
      expect(homePage.view).toBe('<main id="view">')
      expect((yield* render("/nowhere")).status).toBe(404)
      // A failure is drawn too (its error view), and shipped: see test/ssr-errors.test.ts.
      expect(yield* render("/projects/404")).toMatchObject({
        status: 422,
        payload: { screen: "Failed", rendered: true },
      })
    }),
  )

  it.effect("a loader that is not a query's runs on the client only: the server loads none of its screen", () =>
    Effect.gen(function* () {
      homeLoads = 0
      const served = yield* render("/")
      expect(served.payload).toMatchObject({ screen: "Loading", rendered: false, entries: [] })
      expect(homeLoads).toBe(0)
      yield* Effect.provide(
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/")
          const router = yield* Router.make({ routes: Route.tree(routes) }).pipe(
            Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
          )
          yield* router.firstScreen
        }).pipe(Effect.provide(Layer.mergeAll(layerMemory, ProjectById.layer))),
        headless,
      )
      expect(homeLoads).toBe(1)
    }),
  )

  it.effect("the client adopts the shipped entries and draws the screen at once, without fetching", () =>
    Effect.gen(function* () {
      const { payload } = yield* render("/projects/2")
      fetches.length = 0
      const screen = yield* Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/projects/2")
        const router = yield* Router.make({
          routes: Route.tree(routes),
          hydrate: { identity: payload.identity, entries: payload.entries },
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        // Drawn as Router.make returns: nothing was waited for.
        const first = router.snapshot()
        return { first: first.screen, source: first.source }
      }).pipe(Effect.provide(Layer.mergeAll(layerMemory, ProjectById.layer, headless)))
      expect(screen.first).toMatchObject({ _tag: "Ready", routeId: "detail", data: { title: "Project 2 <b>&</b>" } })
      expect(screen.source).toBe("cache")
      expect(fetches).toEqual([])
    }),
  )

  it.effect("a render shipped for another session is not adopted: the client loads its own", () =>
    Effect.gen(function* () {
      const { payload } = yield* render("/projects/3")
      fetches.length = 0
      yield* Effect.provide(
        Effect.gen(function* () {
          const memory = yield* Navigation.makeMemory("https://app.test/projects/3")
          const router = yield* Router.make({
            routes: Route.tree(routes),
            hydrate: { identity: "someone else", entries: payload.entries },
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          yield* router.firstScreen
        }).pipe(Effect.provide(Layer.mergeAll(layerMemory, ProjectById.layer))),
        headless,
      )
      expect(fetches).toEqual(["3"])
    }),
  )

  it.effect("two requests drawn at once draw with their own documents, and never touch the global scope", () =>
    Effect.gen(function* () {
      const [a, b] = yield* Effect.all([render("/projects/a"), render("/projects/b")], { concurrency: "unbounded" })
      expect(a.view).toContain("<h1>Project a")
      expect(a.view).not.toContain("Project b")
      expect(b.view).toContain("<h1>Project b")
      expect(b.view).not.toContain("Project a")
      // Nothing of a server's DOM was left in the global scope (vitest runs this in node).
      expect(typeof globalThis.document).toBe("undefined")
    }),
  )
})
