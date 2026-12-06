// A load that says its output's schema (`Route.output`): the server runs it, draws the
// screen and ships only that output, for no longer than what it read lasts; the client
// adopts it and draws the screen without running the load.
import { Effect, Layer, Schema } from "effect"
import { parseHTML } from "linkedom"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { ServerPayload, ServerRouter } from "../src/router/server"
import { Page } from "../src/router/web"

const counts = { project: 0, owner: 0, loads: 0 }

class ProjectById extends Query.Service<ProjectById>()("test/output/ProjectById", {
  args: { id: Schema.String },
  // What the API gives: more than the page shows, a field it must never publish included.
  success: Schema.Struct({ id: Schema.String, title: Schema.String, ownerId: Schema.String, internalNote: Schema.String }),
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.sync(() => (counts.project++, { id, title: `Project ${id}`, ownerId: `o-${id}`, internalNote: "do not ship" }))
  )
}
class OwnerOf extends Query.Service<OwnerOf>()("test/output/OwnerOf", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, name: Schema.String, email: Schema.String }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ id }) => Effect.sync(() => (counts.owner++, { id, name: `Owner ${id}`, email: "private@example.test" })))
}

/** What the page shows, and all that crosses to the client. */
const ProjectDetail = Schema.Struct({ title: Schema.String, owner: Schema.String })

const detail = Route.define("/projects/:id", {
  id: "detail",
  params: Schema.Struct({ id: Schema.String }),
  load: ({ params }) =>
    Route.output(ProjectDetail, Effect.gen(function*() {
      counts.loads++
      const project = yield* ProjectById.get({ id: params.id })
      const owner = yield* OwnerOf.get({ id: project.ownerId })
      return { title: project.title, owner: owner.name }
    })),
})
const routes = [detail] as const
const pages = [Page.of(detail, { views: { ready: (props) => props.document.createTextNode(`${props.data.title} by ${props.data.owner}`) } })]
const services = Layer.mergeAll(ProjectById.layer, OwnerOf.layer)

const handle = ServerRouter.handler({
  routes,
  pages,
  template: `<!doctype html><html><body><main id="view"></main></body></html>`,
  dom: (html) => parseHTML(html),
})

const render = (path: string) =>
  Effect.runPromise(Effect.gen(function*() {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(Effect.provide(services))
    const html = yield* Effect.promise(() => response.text())
    const raw = html.match(/<script id="router-state" type="application\/json">(.*?)<\/script>/s)?.[1] ?? ""
    return { status: response.status, html, payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw) }
  }).pipe(Effect.provide(Store.layerMemory)))

describe("a load with its output's schema", () => {
  it("is drawn on the server, which ships only the output, encoded with its schema", async () => {
    const { html, payload, status } = await render("/projects/1")
    expect(status).toBe(200)
    expect(payload).toMatchObject({ screen: "Ready", rendered: true })
    expect(html).toContain("Project 1 by Owner o-1")
    // One entry: the output, under the route's key. Nothing the load read on the way.
    expect(payload.entries).toHaveLength(1)
    expect(payload.entries[0]).toMatchObject({ query: "route:detail", result: { _tag: "Success", value: { title: "Project 1", owner: "Owner o-1" } } })
    expect(html).not.toContain("do not ship")
    expect(html).not.toContain("private@example.test")
  })

  it("is shipped for no longer than the shortest-lived query it read", async () => {
    const { payload } = await render("/projects/2")
    // The project is fresh for 5 seconds, the owner for a minute, the route's own for 30.
    const freshFor = payload.entries[0]!.lifetime.freshFor
    expect(freshFor).toBeLessThanOrEqual(5000)
    expect(freshFor).toBeGreaterThan(4000)
  })

  it("is adopted by the client, which draws the screen at once without running the load", async () => {
    const { payload } = await render("/projects/3")
    const before = { ...counts }
    const screen = await Effect.runPromise(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/projects/3")
      const router = yield* Router.make({ routes, hydrate: { identity: payload.identity, entries: payload.entries } }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      return router.snapshot().screen
    }).pipe(Effect.provide(Layer.mergeAll(Store.layerMemory, services)), Effect.scoped))
    expect(screen).toMatchObject({ _tag: "Ready", routeId: "detail", data: { title: "Project 3", owner: "Owner o-3" } })
    expect(counts).toEqual(before)
  })

  it("an output that does not decode with the client's schema is not adopted: the client loads it", async () => {
    const { payload } = await render("/projects/4")
    const broken = payload.entries.map((entry) => ({ ...entry, result: { _tag: "Success" as const, value: { title: 4 } } }))
    const before = counts.loads
    await Effect.runPromise(Effect.gen(function*() {
      const memory = yield* Navigation.makeMemory("https://app.test/projects/4")
      const router = yield* Router.make({ routes, hydrate: { identity: payload.identity, entries: broken } }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      yield* router.firstScreen
    }).pipe(Effect.provide(Layer.mergeAll(Store.layerMemory, services)), Effect.scoped))
    expect(counts.loads).toBe(before + 1)
  })
})
