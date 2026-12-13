import { Effect, Layer, Schema } from "effect"
import { FormAction, Query, Route, Session } from "@adeptus/core"
import { App, Page, PublicConfig } from "@adeptus/core/web"

export class Identity extends PublicConfig.Service<Identity>()("notes/Identity", Schema.String) {}
export const client = { session: Layer.unwrap(Effect.map(PublicConfig.read(Identity), Session.fixed)) }

export const Notes = Schema.Array(Schema.Struct({ id: Schema.Int, title: Schema.String }))
export class MyNotes extends Query.Service<MyNotes>()("notes/List", {
  success: Notes, error: Schema.String,
}) {}
export const queries = [Query.endpoint(MyNotes, { path: "/reads/notes", onTransportError: () => "Unavailable" })]

const title = Schema.Trimmed.check(Schema.isNonEmpty())
const id = Schema.NumberFromString.check(Schema.isInt())
const result = { success: Schema.Boolean, error: Schema.String }
export const create = FormAction.define({ ...result, input: Schema.Struct({ title }) })
export const edit = FormAction.define({ ...result, input: Schema.Struct({ id, title }) })
export const remove = FormAction.define({ ...result, input: Schema.Struct({ id }) })

export const notes = Page.define({
  path: "/account/notes",
  query: () => Route.query(MyNotes, {}),
  actions: ({ action }) => ({
    create: action(create),
    edit: action(edit),
    remove: action(remove),
  }),
  view: (page, { el }) => el("section", {},
    el("h1", {}, "Notes"),
    el("form", { method: "post" },
      el("input", { name: "title", "aria-label": "New title" }),
      el("button", { name: "intent", value: "create" }, "Create")),
    ...page.data.map(note => el("form", { method: "post" },
      el("h2", {}, note.title),
      el("input", { type: "hidden", name: "id", value: String(note.id) }),
      el("input", { name: "title", value: note.title, "aria-label": "Title" }),
      el("button", { name: "intent", value: "edit" }, "Edit"),
      el("button", { name: "intent", value: "remove" }, "Delete")))),
})

export const app = App.define({ pages: [notes] })
