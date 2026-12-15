// A query built from others, as a route's data: the server draws the screen and ships
// only that query's entry (never the parts it read), for no longer than they last, with
// what it was built from; the client adopts it, draws the screen without loading, and
// hears a later change to a part.
import { Effect, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { parseHTML, payloadText } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import { tagOf } from "../../src/core/query/Key"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const counts = { project: 0, owner: 0, detail: 0 }
const owners = new Map<string, string>()

class ProjectById extends Query.Service<ProjectById>()("test/composite/ProjectById", {
  args: { id: Schema.String },
  // What the API gives: more than the page shows, a field it must never publish included.
  success: Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    ownerId: Schema.String,
    internalNote: Schema.String,
  }),
  staleTime: "5 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.sync(
      () => (counts.project++, { id, title: `Project ${id}`, ownerId: `o-${id}`, internalNote: "do not ship" }),
    ),
  )
}
class OwnerOf extends Query.Service<OwnerOf>()("test/composite/OwnerOf", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, name: Schema.String, email: Schema.String }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.sync(() => (counts.owner++, { id, name: owners.get(id) ?? `Owner ${id}`, email: "private@example.test" })),
  )
}
/** What the page shows, and all that crosses to the client. */
class ProjectDetail extends Query.Service<ProjectDetail>()("test/composite/ProjectDetail", {
  args: { id: Schema.String },
  success: Schema.Struct({ title: Schema.String, owner: Schema.String }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.gen(function* () {
      counts.detail++
      const project = yield* ProjectById.get({ id })
      const owner = yield* OwnerOf.get({ id: project.ownerId })
      return { title: project.title, owner: owner.name }
    }).pipe(Effect.orDie),
  )
}

const detail = Route.define({
  id: "detail",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(ProjectDetail, { id: params.id }),
})
const routes = [{ path: "/projects/:id", route: detail }] as const
const app = WebRouter.define({
  router: routerOf(routes),
  pages: {
    detail: {
      views: { ready: (props) => props.document.createTextNode(`${props.data.title} by ${props.data.owner}`) },
    },
  },
})
const services = Layer.provideMerge(ProjectDetail.layer, Layer.mergeAll(ProjectById.layer, OwnerOf.layer))

const handle = served(
  ServerRouter.handler(app, { cache: memoryCache }),
  DocumentShell.layerDom({
    template: `<!doctype html><html><body><main id="view"></main></body></html>`,
    parse: (html) => parseHTML(html),
  }),
)

const render = (path: string) =>
  Effect.gen(function* () {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(
      Effect.provide(Layer.merge(services, headless)),
    )
    const html = yield* Effect.promise(() => response.text())
    const raw = payloadText(html)
    return {
      status: response.status,
      html,
      payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw),
    }
  })

describe("a query built from others, on a server's render", () => {
  it.effect("is drawn on the server, which ships only its own entry, with what it was built from", () =>
    Effect.gen(function* () {
      const { html, payload, status } = yield* render("/projects/1")
      expect(status).toBe(200)
      expect(payload).toMatchObject({ screen: "Ready", rendered: true })
      expect(html).toContain("Project 1 by Owner o-1")
      expect(payload.entries).toHaveLength(1)
      expect(payload.entries[0]).toMatchObject({
        query: "test/composite/ProjectDetail",
        result: { _tag: "Success", value: { title: "Project 1", owner: "Owner o-1" } },
        builtFrom: [tagOf(ProjectById.definition.name), tagOf(OwnerOf.definition.name)],
      })
      expect(payload.entries[0]?.builtFrom).not.toContain(OwnerOf.keyOf({ id: "o-1" }))
      expect(html).not.toContain("do not ship")
      expect(html).not.toContain("private@example.test")
    }),
  )

  it.effect("is shipped for no longer than the shortest-lived part it read", () =>
    Effect.gen(function* () {
      const { payload } = yield* render("/projects/2")
      const freshFor = payload.entries[0]!.lifetime.freshFor
      expect(freshFor).toBeLessThanOrEqual(5000)
      expect(freshFor).toBeGreaterThan(4000)
    }),
  )

  it.effect("is adopted by the client, drawn at once without loading, and a change to a part there reaches it", () =>
    Effect.gen(function* () {
      const { payload } = yield* render("/projects/3")
      const before = { ...counts }
      const seen = yield* Effect.provide(
        Effect.gen(function* () {
          yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
          const memory = yield* Navigation.makeMemory("https://app.test/projects/3")
          const router = yield* Router.make({
            routes: Route.tree(routes),
            hydrate: { identity: payload.identity, entries: payload.entries },
          }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
          const first = router.snapshot().screen
          const drawnWithout = { ...counts }
          owners.set("o-3", "Someone else")
          yield* OwnerOf.invalidate({ id: "o-3" })
          yield* Effect.sleep("20 millis")
          return { first, drawnWithout, after: router.snapshot().screen }
        }).pipe(Effect.provide(Layer.mergeAll(layerMemory, services))),
        headless,
      )
      expect(seen.first).toMatchObject({
        _tag: "Ready",
        routeId: "detail",
        data: { title: "Project 3", owner: "Owner o-3" },
      })
      expect(seen.drawnWithout).toEqual(before)
      expect(seen.after).toMatchObject({ _tag: "Ready", data: { title: "Project 3", owner: "Someone else" } })
    }),
  )
})
