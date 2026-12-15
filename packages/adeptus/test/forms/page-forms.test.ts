import { Context, Effect, Layer, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { FormAction, Router, type ActionFailureOf, type ActionResultOf, type IntentOf } from "../../src"
import * as Navigation from "../../src/navigation"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.NonEmptyString }),
  success: Schema.String,
  error: Schema.Literal("taken"),
})
const editor = Page.define({
  path: "/books/:book",
  params: { book: Schema.NumberFromString },
  search: { lang: Schema.String },
  actions: {
    rename,
    remove: FormAction.define({
      input: Schema.Struct({ revision: Schema.NumberFromString }),
      success: Schema.Boolean,
      error: Schema.Never,
    }),
  },
  view: (page, { el }) =>
    el(
      "form",
      { method: "post" },
      el("input", { name: "title" }),
      el("button", page.intent("rename"), "Save"),
      el("button", { ...page.intent("remove"), class: "danger" }, "Remove"),
    ),
})
const app = App.define({ pages: [editor] })
const origin = "https://forms.test"
const path = "/books/4?lang=en"
const post = (intent: string, title = "Comets") =>
  new Request(origin + path, {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ intent, title }),
  })

it("infers each intent, decoded input, result, error and server requirements", () => {
  expectTypeOf<IntentOf<typeof editor>>().toEqualTypeOf<"rename" | "remove">()
  expectTypeOf<ActionResultOf<typeof editor, "remove">>().toEqualTypeOf<boolean>()
  // The form's own refusal: a request that does not come back is ActionRequestFailed.
  expectTypeOf<ActionFailureOf<typeof editor, "rename">>().toEqualTypeOf<"taken">()
  class Writer extends Context.Service<Writer, boolean>()("forms/Writer") {}
  const remove = ServerActions.bind(editor, "remove", ({ input, params, search }) => {
    expectTypeOf(input.revision).toEqualTypeOf<number>()
    expectTypeOf(params.book).toEqualTypeOf<number>()
    expectTypeOf(search.lang).toEqualTypeOf<string>()
    return Writer
  })
  createServerEntry(app, { actions: [remove], requestLayer: () => Layer.succeed(Writer, true) })
  // @ts-expect-error Server-side services must be provided.
  createServerEntry(app, { actions: [remove] })
})

export function invalidForms(conditional: { readonly actions?: { readonly rename: typeof rename } }) {
  // @ts-expect-error Wrong success codec.
  ServerActions.bind(editor, "rename", () => Effect.succeed(1))
  // @ts-expect-error Wrong domain failure.
  ServerActions.bind(editor, "rename", () => Effect.fail("denied"))
  for (const name of ["rename", "remove"] as const) {
    // @ts-expect-error Narrow the intent before choosing the corresponding result.
    ServerActions.bind(editor, name, () => Effect.succeed("Saved"))
  }
  const save = conditional.actions
    ? rename
    : FormAction.define({ input: rename.input, success: Schema.Boolean, error: Schema.Never })
  const ambiguous = Page.define({ path: "/", actions: { save }, view: (_, ui) => ui.el("p", {}) })
  // @ts-expect-error A single name can also be ambiguous when the contract is a union.
  ServerActions.bind(ambiguous, "save", () => Effect.succeed("Saved"))
  // @ts-expect-error The remove action has no title field.
  ServerActions.bind(editor, "remove", ({ input }) => Effect.succeed(input.title.length > 0))
  // @ts-expect-error Plain action specs must use the action builder.
  Page.define({ path: "/", actions: { send: { run: () => Effect.succeed(true) } }, view: (_, ui) => ui.el("p", {}) })
  // @ts-expect-error Supplying the path generic explicitly must still check the contract.
  Page.define<"/">({ path: "/", actions: { send: { run: () => Effect.void } }, view: (_, ui) => ui.el("p", {}) })
  // @ts-expect-error A callback must call action(rename) to prepare enhanced submissions.
  Page.define({ path: "/", actions: () => ({ rename }), view: (page, ui) => ui.el("button", page.intent("rename")) })
  const local = Page.define({
    path: "/local",
    load: () => Effect.succeed("Title"),
    actions: ({ action }) => ({ submit: action({ run: () => Effect.succeed(true) }) }),
    view: (page, ui) => ui.el("button", page.intent("submit"), page.data),
  })
  expectTypeOf<IntentOf<typeof local>>().toEqualTypeOf<"submit">()
  // @ts-expect-error Client-only actions have no shared form contract.
  ServerActions.bind(local, "submit", () => Effect.succeed(true))
  // @ts-expect-error A conditional spread cannot guarantee that a form exists.
  Page.define({ path: "/maybe", ...conditional, view: (page, ui) => ui.el("button", page.intent("rename")) })
  Page.define({
    path: "/view",
    actions: { rename },
    // @ts-expect-error The button must reference a declared intent.
    view: (page, ui) => ui.el("button", page.intent("typo"), "Oops"),
  })
  const loaded = Page.define({
    path: "/loaded",
    load: () => Effect.succeed("Title"),
    actions: { rename },
    view: (page, ui) => ui.el("button", page.intent("rename"), page.data),
  })
  expectTypeOf<IntentOf<typeof loaded>>().toEqualTypeOf<"rename">()
  ServerActions.bind(loaded, "rename", ({ input }) => Effect.succeed(input.title))
  const advanced = Page.define({
    path: "/custom",
    load: () => Effect.succeed("Title"),
    actions: ({ action }) => ({ save: action({ ...rename, optimistic: ({ input }) => input.title }) }),
    view: (page, ui) => ui.el("button", page.intent("save"), page.data),
  })
  ServerActions.bind(advanced, "save", rename, ({ input }) => Effect.succeed(input.title))
}

it("uses the same form for SSR, native POST and enhanced client submissions", async () => {
  const save = vi.fn()
  const action = ServerActions.bind(
    editor,
    "rename",
    ({ params, search, input }) => {
      save(params.book, search.lang, input.title)
      return input.title === "Taken" ? Effect.fail("taken" as const) : Effect.succeed(input.title)
    },
    {
      errorStatus: (error) => {
        expectTypeOf(error).toEqualTypeOf<"taken">()
        return 409
      },
      fields: ["title"],
    },
  )
  const entry = createServerEntry(app, { actions: [action] })
  const response = await entry.render(
    new Request(origin + path),
    "<html><body><!--router-view--><!--router-tail--></body></html>",
  )
  const html = await response.text()
  expect(html).toContain('name="intent" value="rename"')
  expect(html).toContain('name="intent" value="remove"')
  expect((await entry.handleRequest(post("rename", "")))?.status).toBe(422)
  expect((await entry.handleRequest(post("rename", "Taken")))?.status).toBe(409)
  expect((await entry.handleRequest(post("rename")))?.headers.get("location")).toBe(path)
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const request = new Request(url, init)
    request.headers.set("origin", origin)
    return entry.handleRequest(request)!
  })
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router.make({ routes: app.tree })
        yield* router.firstScreen
        const data = new FormData()
        data.set("intent", "rename")
        data.set("title", "Stars")
        yield* router.submit(path, data)
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory(origin + path))),
      ),
    )
    expect(transport).toHaveBeenCalledTimes(1)
    expect(save.mock.calls).toEqual([
      [4, "en", "Taken"],
      [4, "en", "Comets"],
      [4, "en", "Stars"],
    ])
  } finally {
    transport.mockRestore()
  }
})

it("rejects unknown bindings and refuses unknown or unbound POST intents", async () => {
  // @ts-expect-error The server may only bind this page's forms.
  expect(() => ServerActions.bind(editor, "toString", () => Effect.void)).toThrow(
    expect.objectContaining({
      _tag: "InvalidDeclaration",
      api: "ServerActions.bind",
      reason: "contract-mismatch",
      subject: "toString",
    }),
  )
  const entry = createServerEntry(app, {
    actions: [ServerActions.bind(editor, "rename", () => Effect.succeed("Saved"))],
  })
  expect((await entry.handleRequest(post("toString")))?.status).toBe(404)
  expect((await entry.handleRequest(post("remove")))?.status).toBe(404)
})

it("tells a submission whose request did not come back from the form's own refusal", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"))
  try {
    const failed = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* Router.make({ routes: app.tree })
        yield* router.firstScreen
        const data = new FormData()
        data.set("intent", "rename")
        data.set("title", "Stars")
        return yield* Effect.flip(router.submit(path, data))
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory(origin + path))),
      ),
    )
    expect(failed).toMatchObject({ _tag: "ActionRequestFailed", intent: "rename", status: 0 })
  } finally {
    transport.mockRestore()
  }
})
