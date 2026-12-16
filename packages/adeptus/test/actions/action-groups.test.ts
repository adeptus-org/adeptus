import { Context, Effect, Layer, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { FormAction } from "../../src"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"

const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.NonEmptyString }),
  success: Schema.String,
  error: Schema.Literal("taken").annotate({ httpApiStatus: 409 }),
})
const remove = FormAction.define({
  input: Schema.Struct({ revision: Schema.NumberFromString }),
  success: Schema.Boolean,
  error: Schema.Never,
})
const page = () =>
  Page.define({
    path: "/books/:id",
    params: { id: Schema.NumberFromString },
    search: { lang: Schema.String },
    actions: { rename, remove },
    view: (_, ui) => ui.el("form", { method: "post" }),
  })
const editor = page()
const app = App.define({ pages: [editor] })
const origin = "https://books.test"
const enhanced = { accept: "application/vnd.adeptus.action+json" }
const post = (intent: string, fields: Record<string, string>, headers: Record<string, string> = enhanced) =>
  new Request(origin + "/books/3?lang=en", {
    method: "POST",
    headers: { origin, ...headers },
    body: new URLSearchParams({ intent, ...fields }),
  })
const writers = { rename: () => Effect.succeed("Saved"), remove: () => Effect.succeed(true) }

it("uses each form's input, output, error status, options and services for native and enhanced POSTs", async () => {
  class Allowed extends Context.Service<Allowed, boolean>()("groups/Allowed") {}
  class Prefix extends Context.Service<Prefix, string>()("groups/Prefix") {}
  const calls = vi.fn()
  const actions = ServerActions.forPage(
    editor,
    {
      rename: ({ params, input, search, request }) => {
        expectTypeOf(params.id).toEqualTypeOf<number>()
        expectTypeOf(input.title).toEqualTypeOf<string>()
        expectTypeOf(search.lang).toEqualTypeOf<string>()
        calls(request.method, params.id, input.title, search.lang)
        return input.title === "Taken"
          ? Effect.fail("taken" as const)
          : Effect.map(Prefix, (prefix) => prefix + input.title)
      },
      remove: ({ input }) => {
        expectTypeOf(input.revision).toEqualTypeOf<number>()
        return Effect.map(Allowed, (allowed) => allowed && input.revision === 2)
      },
    },
    {
      rename: { fields: ["title"] },
      remove: { redirect: "/books" },
    },
  )
  const prefix = Layer.succeed(Prefix, "New ")
  const allowed = Layer.succeed(Allowed, true)
  // @ts-expect-error The remove handler requires Allowed.
  createServerEntry(app, { actions, requestLayer: () => prefix })
  // @ts-expect-error The rename handler requires Prefix.
  createServerEntry(app, { actions, requestLayer: () => allowed })
  const entry = createServerEntry(app, { actions, requestLayer: () => Layer.merge(prefix, allowed) })
  const invalid = await entry.handleRequest(post("rename", { title: "", hidden: "secret" }, {}))
  expect(invalid?.status).toBe(422)
  const html = await invalid?.text()
  expect(html).toContain('name="title"')
  expect(html).not.toContain("secret")
  expect((await entry.handleRequest(post("rename", { title: "Name" }, { origin: "https://other.test" })))?.status).toBe(
    403,
  )
  expect(calls).not.toHaveBeenCalled()
  expect(await (await entry.handleRequest(post("rename", { title: "Stars" })))?.json()).toEqual({
    _tag: "Success",
    value: "New Stars",
  })
  expect(calls.mock.calls).toEqual([["POST", 3, "Stars", "en"]])
  expect((await entry.handleRequest(post("rename", { title: "Taken" })))?.status).toBe(409)
  expect(await (await entry.handleRequest(post("remove", { revision: "2" })))?.json()).toEqual({
    _tag: "Success",
    value: true,
  })
  expect((await entry.handleRequest(post("remove", { revision: "2" }, {})))?.headers.get("location")).toBe("/books")
})

it("preserves branch services while requiring the other branch's dependencies", async () => {
  class Author extends Context.Service<Author, string>()("groups/Author") {}
  const layout = App.layout({
    path: "/books",
    pages: [editor],
    provides: Layer.succeed(Author, "owner"),
    view: (_, ui) => ui.outlet(),
  })
  const other = Page.define({ path: "/other", actions: { rename }, view: (_, ui) => ui.el("p", {}) })
  const site = App.define({ pages: [layout, other] })
  const actions = ServerActions.forPage(editor, { rename: () => Author, remove: writers.remove })
  const entry = createServerEntry(site, { actions })
  expect(await (await entry.handleRequest(post("rename", { title: "Sky" })))?.json()).toEqual({
    _tag: "Success",
    value: "owner",
  })
  const more = ServerActions.forPage(other, { rename: () => Author })
  // @ts-expect-error Author is only provided under /books.
  createServerEntry(site, { actions: [...actions, ...more] })
  createServerEntry(site, { actions: [...actions, ...more], requestLayer: () => Layer.succeed(Author, "guest") })
})

it("gets the writers from each request's Layer after the guard, releasing them on all exits", async () => {
  const events: string[] = []
  const restricted = Page.define({
    path: "/books/:id",
    params: { id: Schema.NumberFromString },
    actions: { rename },
    guard: () =>
      Effect.sync(() => {
        events.push("guard")
      }),
    view: (_, ui) => ui.el("p", {}),
  })
  const site = App.define({ pages: [restricted] })
  const { Key, bindings } = ServerActions.service(restricted)
  const entry = createServerEntry(site, {
    actions: bindings,
    requestLayer: (req) =>
      Layer.effect(
        Key,
        Effect.acquireRelease(
          Effect.sync(() => {
            events.push("acquire")
            return Key.of({
              rename: ({ params, input }) => {
                events.push("write")
                return input.title === "Taken"
                  ? Effect.fail("taken" as const)
                  : Effect.succeed(req.headers.get("x-user") + "/" + params.id + "/" + input.title)
              },
            })
          }),
          () =>
            Effect.sync(() => {
              events.push("release")
            }),
        ),
      ),
  })
  const send = (user: string, title: string) =>
    entry.handleRequest(post("rename", { title }, { ...enhanced, "x-user": user }))!
  expect((await send("A", "")).status).toBe(422)
  expect(events.splice(0)).toEqual(["acquire", "guard", "release"])
  expect((await send("A", "Taken")).status).toBe(409)
  expect(events.splice(0)).toEqual(["acquire", "guard", "write", "release"])
  const results = await Promise.all([send("A", "First"), send("B", "Second")])
  expect(await Promise.all(results.map((result) => result.json()))).toEqual([
    { _tag: "Success", value: "A/3/First" },
    { _tag: "Success", value: "B/3/Second" },
  ])
  expect(events.filter((event) => event === "release")).toHaveLength(2)
})

it("can declare independent apps and action services before a Worker has a request", () => {
  // Worker module initialization has no access to Web Crypto randomness.
  vi.stubGlobal("crypto", undefined)
  try {
    const one = page()
    const two = page()
    expect(App.define({ pages: [one] }).router.key).not.toBe(App.define({ pages: [two] }).router.key)
    expect(ServerActions.service(one).Key.key).not.toBe(ServerActions.service(two).Key.key)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("shares only the same page's key and keeps same-path apps distinct", async () => {
  const first = ServerActions.service(editor)
  const second = ServerActions.service(page())
  expect(first.Key).toBe(ServerActions.service(editor).Key)
  expect(first.Key.key).not.toBe(second.Key.key)
  // Named by its page, so a missing writer says whose it is.
  expect(first.Key.key).toContain("adeptus/server/actions:" + String(editor.id) + "#")
  const entry = createServerEntry(app, {
    actions: first.bindings,
    requestLayer: () =>
      Layer.merge(
        Layer.succeed(first.Key, writers),
        Layer.succeed(second.Key, { ...writers, rename: () => Effect.succeed("Wrong app") }),
      ),
  })
  expect(await (await entry.handleRequest(post("rename", { title: "Stars" })))?.json()).toEqual({
    _tag: "Success",
    value: "Saved",
  })
  expect(() =>
    createServerEntry(app, { actions: second.bindings, requestLayer: () => Layer.succeed(second.Key, writers) }),
  ).toThrow(expect.objectContaining({ reason: "contract-mismatch" }))
})

it("lets a writer use the selected page's services and only runs after a successful guard", async () => {
  class Book extends Context.Service<Book, string>()("groups/Book") {}
  const save = vi.fn()
  const guarded = Page.define({
    path: "/books/:id",
    params: { id: Schema.NumberFromString },
    actions: { rename },
    guard: ({ params }) => (params.id === 3 ? Effect.void : Effect.fail("denied")),
    provides: ({ params }) => Layer.succeed(Book, "book " + params.id),
    view: (_, ui) => ui.el("p", {}),
  })
  const { Key, bindings } = ServerActions.service(guarded)
  const entry = createServerEntry(App.define({ pages: [guarded] }), {
    actions: bindings,
    requestLayer: () =>
      Layer.succeed(Key, {
        rename: ({ input }) =>
          Effect.map(Book, (book) => {
            save(book, input.title)
            return book
          }),
      }),
  })
  const denied = new Request(origin + "/books/1", post("rename", { title: "Wrong" }))
  expect((await entry.handleRequest(denied))?.status).toBe(403)
  expect(save).not.toHaveBeenCalled()
  expect((await entry.handleRequest(post("rename", { title: "New" })))?.status).toBe(200)
  expect(save.mock.calls).toEqual([["book 3", "New"]])
})

it("keeps partial bind and checks complete groups in untyped code", async () => {
  const group = ServerActions.forPage(editor, writers)
  const single = ServerActions.bind(editor, "rename", writers.rename)
  expect(() => createServerEntry(app, { actions: [...group, single] })).toThrow(
    expect.objectContaining({ reason: "duplicate-binding" }),
  )
  const partial = createServerEntry(app, { actions: [single] })
  expect((await partial.handleRequest(post("remove", { revision: "2" })))?.status).toBe(404)
  // @ts-expect-error A group needs a writer for remove.
  expect(() => ServerActions.forPage(editor, { rename: writers.rename })).toThrow(
    expect.objectContaining({ reason: "missing-handler" }),
  )
  const unknown = { ...writers, toString: () => Effect.succeed("typo") }
  // @ts-expect-error Unknown intents are rejected even on a variable.
  expect(() => ServerActions.forPage(editor, unknown)).toThrow(expect.objectContaining({ reason: "unknown-intent" }))
  // @ts-expect-error Settings must belong to a declared form.
  expect(() => ServerActions.service(editor, { renamed: {} })).toThrow(
    expect.objectContaining({ reason: "unknown-intent" }),
  )
  const empty = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}) })
  // @ts-expect-error A page without forms cannot register a writer service.
  expect(() => ServerActions.service(empty)).toThrow(expect.objectContaining({ reason: "no-forms" }))
})

export function invalidGroups(flag: boolean) {
  // @ts-expect-error Expected string.
  ServerActions.forPage(editor, { ...writers, rename: writers.remove })
  // @ts-expect-error The declared domain error is "taken".
  ServerActions.forPage(editor, { ...writers, rename: () => Effect.fail("invalid") })
  // @ts-expect-error remove has no title field.
  ServerActions.forPage(editor, { ...writers, remove: ({ input }) => Effect.succeed(!!input.title) })
  const live = ServerActions.service(editor)
  // @ts-expect-error No request layer for the writers.
  createServerEntry(app, { actions: live.bindings })
  // @ts-expect-error The remove handler cannot return a string.
  Layer.succeed(live.Key, { ...writers, remove: writers.rename })
  // @ts-expect-error Missing remove.
  Layer.succeed(live.Key, { rename: writers.rename })
  const dynamic = Page.define({
    path: "/",
    actions: { save: flag ? rename : remove },
    view: (_, ui) => ui.el("p", {}),
  })
  // @ts-expect-error The result codec cannot vary behind a single intent.
  ServerActions.forPage(dynamic, { save: writers.rename })
  // @ts-expect-error A static writer service also needs an unambiguous contract.
  ServerActions.service(dynamic)
}
