import { Effect, Layer, Ref, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, Query, Route } from "../../src"
import { ServerActions, createServerEntry } from "../../src/server"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

it.effect("native and enhanced submissions both reach the same server handler without preparing the query", () =>
  Effect.gen(function* () {
    const writes: string[] = []
    const save = FormAction.define({
      input: Schema.Struct({ title: Schema.String }),
      success: Schema.String,
      error: Schema.Never,
    })
    const item = Query.define("action/form/item", {
      args: { id: Schema.NonEmptyString },
      success: Schema.String,
      fetch: () => Effect.succeed("item"),
    })
    const home = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}) })
    const page = Page.define({
      path: "/edit",
      actions: { save },
      query: () => Route.query(item, { id: "" }),
      view: (_, ui) => ui.el("p", {}),
    })
    const app = App.define({ pages: [home, page] })
    const actions = ServerActions.forPage(page, {
      save: ({ input }) =>
        Effect.as(
          Effect.sync(() => writes.push(input.title)),
          input.title,
        ),
    })
    const native = yield* Testing.server(app, { actions })
    expect((yield* native.submit("/edit", "save", { title: "native" })).status).toBe(303)
    const entry = createServerEntry(app, { actions })
    yield* Effect.addFinalizer(() => Effect.promise(() => entry.dispose()))
    const transport = Layer.succeed(FormAction.Fetch, async (url, init) => {
      const request = new Request(url, init)
      request.headers.set("origin", url.origin)
      return (await entry.handleRequest(request)) ?? new Response(null, { status: 404 })
    })
    const router = yield* Testing.router(app, { services: transport })
    expect(yield* router.act(page, "save", "/edit", { title: "enhanced" })).toBe("enhanced")
    expect(writes).toEqual(["native", "enhanced"])
  }),
)

it.effect("an independent write resolves only its address, even when its query key cannot encode", () =>
  Effect.gen(function* () {
    const described: string[] = []
    const writes = yield* Ref.make(0)
    const item = Query.define("action/item", {
      args: { id: Schema.NonEmptyString },
      success: Schema.String,
      fetch: () => Effect.succeed("item"),
    })
    const home = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}) })
    const edit = Page.define({
      path: "/edit",
      query: ({ url }) => {
        described.push(url.pathname)
        return Route.query(item, { id: "" })
      },
      actions: ({ action }) => ({
        save: action({ run: () => Ref.update(writes, (n) => n + 1), invalidates: () => [] }),
      }),
      view: (_, ui) => ui.el("p", {}),
    })
    const router = yield* Testing.router(App.define({ pages: [home, edit] }))
    yield* router.act(edit, "save", "/edit")
    expect(yield* Ref.get(writes)).toBe(1)
    expect(described).toEqual([])
  }),
)

it.effect("an inherited guard protects the document and the form before any read or write", () =>
  Effect.gen(function* () {
    const events: string[] = []
    const save = FormAction.define({ input: Schema.Struct({}), success: Schema.String, error: Schema.Never })
    class Restricted {
      readonly path = "/restricted"
      readonly #login = "/login"
      get ssr(): true {
        return true
      }
      guard() {
        return Route.redirect(this.#login)
      }
      readonly load = {
        success: Schema.String,
        run: () =>
          Effect.sync(() => {
            events.push("read")
            return "private"
          }),
      }
      readonly actions = { save }
      view({ data }: { data: string }, ui: Page.TemplateUI) {
        return ui.el("p", {}, data)
      }
    }
    const restricted = Page.define(new Restricted())
    const server = yield* Testing.server(App.define({ pages: [restricted] }), {
      actions: ServerActions.forPage(restricted, {
        save: () =>
          Effect.sync(() => {
            events.push("write")
            return "ok"
          }),
      }),
    })
    const get = yield* server.fetch("/restricted")
    const post = yield* server.submit("/restricted", "save")
    expect(events).toEqual([])
    expect(get.headers.get("location")).toContain("/login")
    expect(post.headers.get("location")).toContain("/login")
  }),
)
