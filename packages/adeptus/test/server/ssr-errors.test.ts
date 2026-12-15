// A first screen that fails on a server: drawn there with its error view and the status
// the app says, and shipped, so the client draws the same failure without loading again.
// An error its query declares travels typed; a defect, as a bare marker.
import { Effect, Layer, Option, Schema } from "effect"
import { parseHTML, payloadText } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { id: Schema.String, reason: Schema.String }) {}
const fetches: Array<string> = []

class ItemById extends Query.Service<ItemById>()("test/ssr-errors/ItemById", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String }),
  error: NotFound,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.suspend(() => {
      fetches.push(id)
      if (id === "missing") return Effect.fail(new NotFound({ id, reason: "no such item" }))
      if (id === "broken") return Effect.die(new Error("SECRET STACK DETAIL"))
      return Effect.succeed({ id })
    }),
  )
}

const item = Route.define({
  id: "item",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(ItemById, { id: params.id }),
  onLoadError: () => "destination",
})
const routes = [{ path: "/items/:id", route: item }] as const
const app = WebRouter.define({
  router: routerOf(routes),
  pages: { item: { views: { ready: (props) => props.document.createTextNode(props.data.id) } } },
  screens: {
    error: (props) => {
      const p = props.document.createElement("p")
      p.className = "error"
      p.textContent = props.error._tag === "LoadFailed" ? `not found: ${props.error.error.reason}` : "something broke"
      return p
    },
  },
})
const handle = served(
  ServerRouter.handler(app, {
    cache: testCache,
    status: (state) =>
      Option.as(
        Option.liftPredicate(state.screen, (screen) => screen._tag === "Failed" && screen.error._tag === "LoadFailed"),
        404,
      ),
  }),
  DocumentShell.layerDom({
    template: `<!doctype html><html><body><main id="view"></main></body></html>`,
    parse: (html) => parseHTML(html),
  }),
)

const render = (path: string) =>
  Effect.gen(function* () {
    const response = yield* handle(new Request(`https://app.test${path}`)).pipe(
      Effect.provide(Layer.merge(ItemById.layer, headless)),
    )
    const html = yield* Effect.promise(() => response.text())
    const raw = payloadText(html)
    return {
      status: response.status,
      html,
      payload: Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(raw),
    }
  })

const hydrate = (path: string, payload: ServerPayload) =>
  Effect.provide(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory(`https://app.test${path}`)
      const router = yield* Router.make({
        routes: Route.tree(routes),
        hydrate: { identity: payload.identity, entries: payload.entries },
      }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
      yield* router.firstScreen
      const first = router.snapshot().screen
      const fetchesBefore = fetches.length
      // Retry: loads it, as a reload would.
      yield* Effect.exit(router.reload)
      yield* Effect.sleep("20 millis")
      return { first, fetchesBefore, fetchesAfterRetry: fetches.length }
    }).pipe(Effect.provide(Layer.mergeAll(layerMemory, ItemById.layer))),
    headless,
  )

describe("a first screen that fails on the server", () => {
  it.live("an error its query declares: drawn with its status, shipped typed, adopted without loading again", () =>
    Effect.gen(function* () {
      fetches.length = 0
      const { html, payload, status } = yield* render("/items/missing")
      expect(status).toBe(404)
      expect(html).toContain('<p class="error">not found: no such item</p>')
      expect(payload).toMatchObject({ screen: "Failed", rendered: true })
      expect(payload.entries).toEqual([
        {
          key: ItemById.keyOf({ id: "missing" }),
          query: "test/ssr-errors/ItemById",
          lifetime: { freshFor: 0, usableFor: 0 },
          result: { _tag: "Failure", error: { _tag: "NotFound", id: "missing", reason: "no such item" } },
        },
      ])
      expect(fetches).toEqual(["missing"])
      const client = yield* hydrate("/items/missing", payload)
      expect(client.first).toMatchObject({
        _tag: "Failed",
        error: { _tag: "LoadFailed", error: { _tag: "NotFound", reason: "no such item" } },
      })
      // Drawn from what the server shipped: the client asked for nothing.
      expect(client.fetchesBefore).toBe(1)
      // A retry asks again.
      expect(client.fetchesAfterRetry).toBe(2)
    }),
  )

  it.live("a defect: drawn as a failure, shipped as a bare marker with nothing of what happened", () =>
    Effect.gen(function* () {
      fetches.length = 0
      const { html, payload, status } = yield* render("/items/broken")
      expect(status).toBe(500)
      expect(html).toContain('<p class="error">something broke</p>')
      expect(html).not.toContain("SECRET STACK DETAIL")
      expect(payload.entries).toMatchObject([{ query: "test/ssr-errors/ItemById", result: { _tag: "Defect" } }])
      const client = yield* hydrate("/items/broken", payload)
      expect(client.first).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
      expect(client.fetchesBefore).toBe(1)
    }),
  )
})
