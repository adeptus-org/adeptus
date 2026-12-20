// Page.define infers its data from `load` or `query` before it types `actions`, with
// or without path params: the edit-by-id page with an optimistic action compiles.
import { Effect, Schema } from "effect"
import { FormAction, Query, Route, type LoadError } from "../../src"
import { App, Page } from "../../src/web"
import { expectTypeOf } from "vitest"

class Note extends Schema.Class<Note>("test/Note")({ id: Schema.String, title: Schema.String }) {}
class NoteById extends Query.Service<NoteById>()("test/NoteById", {
  args: { id: Schema.String },
  success: Note,
  error: Schema.Literals(["missing", "private"]),
}) {}
const renameInput = Schema.Struct({ title: Schema.String })
type Plain = { id: string; title: string }

// params + load + builder + optimistic
const byLoad = Page.define({
  path: "/notes/:id",
  params: { id: Schema.String },
  load: ({ params }) => Effect.succeed({ id: params.id, title: "t" }),
  actions: ({ action }) => ({
    rename: action({
      input: renameInput,
      optimistic: ({ data, input }) => {
        expectTypeOf(data).toEqualTypeOf<Plain>()
        return { ...data, title: input.title }
      },
      run: ({ params, input }) => Effect.succeed(params.id + input.title),
    }),
  }),
  view: (page, ui) => {
    expectTypeOf(page.data).toEqualTypeOf<Plain>()
    page.intent("rename")
    return ui.el("h1", {}, page.data.title)
  },
})

// params + query + builder + optimistic
const byQuery = Page.define({
  path: "/q/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(NoteById, { id: params.id }),
  actions: ({ action }) => ({
    rename: action({
      input: renameInput,
      optimistic: ({ data, input }) => {
        expectTypeOf(data).toEqualTypeOf<Note>()
        return new Note({ ...data, title: input.title })
      },
      run: () => Effect.void,
    }),
  }),
  head: (page) => {
    if (page._tag === "Failed") {
      expectTypeOf(page.error).toEqualTypeOf<LoadError<"missing" | "private">>()
      return { title: page.error.message }
    }
    expectTypeOf(page.data).toEqualTypeOf<Note>()
    return { title: page.data.title }
  },
  view: (page, ui) => {
    expectTypeOf(page.data).toEqualTypeOf<Note>()
    page.intent("rename")
    // @ts-expect-error the view still knows the callback's exact intents
    page.intent("remove")
    return ui.el("h1", {}, page.data.title)
  },
})

// params + query + a shared FormAction contract spread into the builder + optimistic
const renameForm = FormAction.define({ input: renameInput, success: Note, error: Schema.String })
const byForm = Page.define({
  path: "/f/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(NoteById, { id: params.id }),
  actions: ({ action }) => ({
    rename: action({
      ...renameForm,
      optimistic: ({ data, input }) => new Note({ ...data, title: input.title }),
      run: renameForm.run,
    }),
  }),
  head: (page) => ({ title: page._tag === "Ready" ? page.data.title : page.error.message }),
  view: (page, ui) => ui.el("h1", {}, page.data.title),
})

// params + server-rendered load + search + builder + optimistic, actions before load
const bySsr = Page.define({
  path: "/s/:id",
  params: { id: Schema.String },
  search: { tab: Schema.optional(Schema.String) },
  actions: ({ action }) => ({
    rename: action({
      input: renameInput,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ search }) => Effect.succeed(search.tab),
    }),
  }),
  load: {
    success: Schema.Struct({ id: Schema.String, title: Schema.String }),
    error: Schema.Literal("missing"),
    run: ({ params, search }) => Effect.succeed({ id: params.id, title: search.tab ?? "" }),
  },
  ssr: true,
  head: (page) => {
    if (page._tag === "Failed") {
      expectTypeOf(page.error).toEqualTypeOf<LoadError<"missing">>()
      return { title: page.error.message }
    }
    expectTypeOf(page.data).toEqualTypeOf<Readonly<Plain>>()
    return { title: page.data.title }
  },
  view: (page, ui) => ui.el("h1", {}, page.data.title),
})

// no params + load + builder + optimistic
const noParams = Page.define({
  path: "/plain",
  load: () => Effect.succeed({ id: "1", title: "t" }),
  actions: ({ action }) => ({
    rename: action({
      input: renameInput,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: () => Effect.void,
    }),
  }),
  view: (page, ui) => ui.el("h1", {}, page.data.title),
})

// params + load + the record of shared contracts (no builder)
const byRecord = Page.define({
  path: "/r/:id",
  params: { id: Schema.String },
  load: ({ params }) => Effect.succeed({ id: params.id, title: "t" }),
  actions: { rename: renameForm },
  view: (page, ui) => {
    page.intent("rename")
    return ui.el("h1", {}, page.data.title)
  },
})

// A layout declares the same way.
const noteLayout = App.layout({
  path: "/l/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(NoteById, { id: params.id }),
  actions: ({ action }) => ({
    rename: action({
      input: renameInput,
      optimistic: ({ data, input }) => new Note({ ...data, title: input.title }),
      run: () => Effect.void,
    }),
  }),
  view: (page, ui) => ui.el("section", {}, page.data.title, ui.outlet()),
  pages: [Page.define({ path: "/l/:id", params: { id: Schema.String }, view: (_, ui) => ui.el("p", {}, "index") })],
})

App.define({ pages: [byLoad, byQuery, byForm, bySsr, noParams, byRecord, noteLayout] })

Page.define({
  path: "/bad/:id",
  params: { id: Schema.String },
  load: ({ params }) => Effect.succeed({ id: params.id, title: "t" }),
  actions: ({ action }) => ({
    rename: action({
      // @ts-expect-error the optimistic data must be the page's data
      optimistic: ({ data }) => ({ ...data, title: 1 }),
      run: () => Effect.void,
    }),
  }),
  view: (page, ui) => ui.el("h1", {}, page.data.title),
})

// A mutable array from `load` fits a schema of a readonly one: the page's data is the
// schema's, which is what a server-rendered page decodes.
Page.define({
  path: "/c",
  load: { success: Schema.Struct({ r: Schema.Array(Schema.Number) }), run: () => Effect.succeed({ r: [1] }) },
  view: (page, ui) => {
    expectTypeOf(page.data).toEqualTypeOf<{ readonly r: ReadonlyArray<number> }>()
    return ui.el("p", {}, String(page.data.r.length))
  },
})
Page.define({
  path: "/c/:id",
  params: { id: Schema.String },
  load: {
    success: Schema.Struct({ rows: Schema.Array(Schema.String) }),
    run: ({ params }) => Effect.succeed({ rows: [params.id] }),
  },
  ssr: true,
  view: (page, ui) => ui.el("p", {}, page.data.rows.join()),
})
Route.define({
  id: "c",
  load: { success: Schema.Struct({ r: Schema.Array(Schema.Number) }), run: () => Effect.succeed({ r: [1] }) },
})
const nums = Schema.Struct({ r: Schema.Array(Schema.Number) })
Page.define({
  path: "/c2",
  // @ts-expect-error the schema must still encode what `load` gives
  load: { success: nums, run: () => Effect.succeed({ r: ["1"] }) },
  view: (_, u) => u.el("p", {}),
})

// A head may mix `name`, `property` and `http-equiv` meta tags.
Page.define({
  path: "/x",
  head: () => ({
    meta: [
      { name: "description", content: "b" },
      { property: "og:title", content: "d" },
      { "http-equiv": "refresh", content: "5" },
    ],
  }),
  view: (_, ui) => ui.el("p", {}, "x"),
})
Page.define({
  path: "/x/:id",
  params: { id: Schema.String },
  load: ({ params }) => Effect.succeed(params.id),
  head: (page) => {
    const content = page._tag === "Ready" ? page.data : page.error.message
    return {
      meta: [
        { name: "description", content },
        { property: "og:title", content },
      ],
    }
  },
  view: (_, ui) => ui.el("p", {}, "x"),
})
