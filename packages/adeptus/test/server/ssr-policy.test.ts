import { Effect, Ref, Schema, SchemaGetter } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { ServerPayload } from "../../src/internal"
import { Testing } from "../../src/testing"
import { App, Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { payloadText } from "../support/html"

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const documentState = (response: Response) =>
  Effect.map(
    Effect.promise(() => response.text()),
    (html) => decode(payloadText(html)),
  )

class Drafts extends Query.Service<Drafts>()("test/browser-drafts", { success: Schema.String }) {}

it.effect("fails the document without sending a first-screen value its codec cannot encode", () =>
  Effect.gen(function* () {
    const query = Query.define("test/unencodable", {
      success: Schema.String.pipe(
        Schema.decodeTo(Schema.String, {
          decode: SchemaGetter.transform((value) => value),
          encode: SchemaGetter.forbiddenEncoding,
        }),
      ),
      fetch: () => Effect.succeed("private value"),
    })
    const page = Page.define({
      path: "/",
      query: () => Route.query(query, {}),
      view: (page, ui) => ui.el("p", {}, page.data),
    })
    const server = yield* Testing.server(App.define({ pages: [page] }))
    const response = yield* server.fetch("/")
    expect(response.status).toBe(500)
    expect(yield* Effect.promise(() => response.text())).toBe("Internal Server Error")
  }),
)

it.effect("a failure outside the declared result contract is a defect on both sides", () =>
  Effect.gen(function* () {
    const page = Page.define({
      path: "/",
      ssr: true,
      load: { success: Schema.String, error: Schema.NonEmptyString, run: () => Effect.fail("") },
      view: (_, ui) => ui.el("p", {}),
    })
    const app = App.define({ pages: [page] })
    const router = yield* Testing.router(app)
    expect((yield* router.state).screen).toMatchObject({ _tag: "Failed", error: { _tag: "LoadDefect" } })
    const server = yield* Testing.server(app)
    const response = yield* server.fetch("/")
    expect(response.status).toBe(500)
    expect(yield* documentState(response)).toMatchObject({ entries: [{ result: { _tag: "Defect" } }] })
  }),
)

it.effect("respects an inherited SSR opt-out on a page, layout and standalone route", () =>
  Effect.gen(function* () {
    const reads = yield* Ref.make(0)
    const drafts = Query.define("test/private-drafts", {
      success: Schema.String,
      fetch: () =>
        Effect.as(
          Ref.update(reads, (n) => n + 1),
          "local draft",
        ),
    })
    class ClientConfig {
      get ssr(): false {
        return false
      }
      readonly query = () => Route.query(drafts, {})
    }
    class PageConfig extends ClientConfig {
      readonly path = "/draft"
      view({ data }: { data: string }, ui: Page.TemplateUI) {
        return ui.el("p", {}, data)
      }
    }
    class LayoutConfig extends ClientConfig {
      readonly path = "/folder"
      readonly pages = [Page.define({ path: "/folder/item", view: (_, ui) => ui.el("p", {}) })] as const
      view(_: unknown, ui: Page.TemplateUI) {
        return ui.outlet()
      }
    }
    class RouteConfig extends ClientConfig {
      readonly id = "draft"
    }
    const app = App.define({ pages: [Page.define(new PageConfig()), App.layout(new LayoutConfig())] })
    const server = yield* Testing.server(app)
    const route = Route.define(new RouteConfig())
    const standalone = yield* Testing.server(
      WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: { draft: { views: { ready: Page.template(route, (page, ui) => ui.el("p", {}, page.data)) } } },
      }),
    )
    for (const response of [
      yield* server.fetch("/draft"),
      yield* server.fetch("/folder/item"),
      yield* standalone.fetch("/"),
    ]) {
      expect(yield* documentState(response)).toMatchObject({ screen: "Loading", entries: [] })
    }
    expect(yield* Ref.get(reads)).toBe(0)
  }),
)

it.effect("treats a class with a static run method as a configured loader", () =>
  Effect.gen(function* () {
    class DraftLoader {
      static readonly success = Schema.String
      static readonly #title = "static draft"
      static run() {
        return Effect.succeed(this.#title)
      }
    }
    const page = Page.define({
      path: "/",
      ssr: true,
      load: DraftLoader,
      view: ({ data }, ui) => ui.el("p", {}, data),
    })
    const app = App.define({ pages: [page] })
    const server = yield* Testing.server(app)
    expect(yield* documentState(yield* server.fetch("/"))).toMatchObject({ screen: "Ready" })
    const router = yield* Testing.router(app)
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", data: "static draft" })
  }),
)

it.effect("keeps inherited loader callbacks and their original receiver", () =>
  Effect.gen(function* () {
    class DraftLoader {
      readonly #title = "working draft"
      get success() {
        return Schema.String
      }
      key() {
        return this.#title
      }
      tags() {
        return [Query.tag(this.#title)]
      }
      run() {
        return Effect.succeed(this.#title)
      }
    }
    const page = Page.define({
      path: "/",
      ssr: true,
      load: new DraftLoader(),
      view: ({ data }, ui) => ui.el("p", {}, data),
    })
    const app = App.define({ pages: [page] })
    expect(
      yield* page.load({
        params: {},
        search: {},
        url: new URL("https://drafts.test/"),
        signal: new AbortController().signal,
      }),
    ).toBe("working draft")
    const server = yield* Testing.server(app)
    const payload = yield* documentState(yield* server.fetch("/"))
    expect(payload).toMatchObject({ screen: "Ready", entries: [{ key: "working draft" }] })
    const router = yield* Testing.router(app)
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", data: "working draft" })
  }),
)

it.effect("defers a client query without requiring its service on the server, then reads it in the browser", () =>
  Effect.gen(function* () {
    const described: string[] = []
    const page = Page.define({
      path: "/",
      ssr: false,
      query: ({ url }) => {
        described.push(url.pathname)
        return Route.query(Drafts, {})
      },
      view: ({ data }, ui) => ui.el("p", {}, data),
    })
    const app = App.define({ pages: [page] })
    const server = yield* Testing.server(app)
    const payload = yield* documentState(yield* server.fetch("/"))
    expect(payload).toMatchObject({ screen: "Loading", entries: [] })
    expect(described).toEqual([])
    const router = yield* Testing.router(app, { services: Drafts.toLayer(() => Effect.succeed("local draft")) })
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", data: "local draft" })
    expect(described).toEqual(["/"])
  }),
)

it.effect("does not encode a parent query key for a client-only leaf", () =>
  Effect.gen(function* () {
    const encodes = yield* Ref.make(0)
    const name = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.passthrough(),
        encode: SchemaGetter.transformEffect((value) =>
          Effect.as(
            Ref.update(encodes, (n) => n + 1),
            value,
          ),
        ),
      }),
    )
    const parent = Query.define("test/area", {
      args: { name },
      success: Schema.String,
      fetch: ({ name }) => Effect.succeed(name),
    })
    const child = Page.define({ path: "/area/item", ssr: false, view: (_, ui) => ui.el("p", {}) })
    const area = App.layout({
      path: "/area",
      pages: [child],
      query: () => Route.query(parent, { name: "area" }),
      view: (_, ui) => ui.outlet(),
    })
    const server = yield* Testing.server(App.define({ pages: [area] }))
    expect(yield* documentState(yield* server.fetch("/area/item"))).toMatchObject({ screen: "Loading" })
    expect(yield* Ref.get(encodes)).toBe(0)
  }),
)

it.effect("a client-only layout defers the entire branch but still runs its guard", () =>
  Effect.gen(function* () {
    const events = yield* Ref.make<ReadonlyArray<string>>([])
    const record = (name: string) => Ref.update(events, (seen) => [...seen, name])
    const page = Page.define({
      path: "/local/draft",
      ssr: true,
      load: { success: Schema.String, run: () => Effect.as(record("load"), "draft") },
      view: ({ data }, ui) => ui.el("p", {}, data),
    })
    const layout = App.layout({
      path: "/local",
      pages: [page],
      ssr: false,
      guard: () => record("guard"),
      view: (_, ui) => ui.outlet(),
    })
    const server = yield* Testing.server(App.define({ pages: [layout] }))
    expect(yield* documentState(yield* server.fetch("/local/draft"))).toMatchObject({ screen: "Loading", entries: [] })
    expect(yield* Ref.get(events)).toEqual(["guard"])
  }),
)

it.effect("uses the same query contract for implicit and explicit SSR", () =>
  Effect.gen(function* () {
    const query = () => Route.query(Drafts, {})
    const view = ({ data }: { data: string }, ui: Page.TemplateUI) => ui.el("p", {}, data)
    const home = Page.define({ path: "/", query, view })
    const other = Page.define({ path: "/explicit", ssr: true, query, view })
    const server = yield* Testing.server(App.define({ pages: [home, other] }), {
      services: Drafts.toLayer(() => Effect.succeed("public draft")),
    })
    for (const path of ["/", "/explicit"]) {
      const payload = yield* documentState(yield* server.fetch(path))
      expect(payload.screen).toBe("Ready")
      expect(payload.entries[0]?.result).toMatchObject({ _tag: "Success" })
    }
  }),
)
