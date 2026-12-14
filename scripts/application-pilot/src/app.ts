import { Effect, Layer, Schema } from "effect"
import { FormAction, Query, Route, Session } from "@adeptus/core"
import { App, Form, Page, PublicConfig } from "@adeptus/core/web"

export class Identity extends PublicConfig.Service<Identity>()("notes/Identity", Schema.String) {}
export const client = { session: Layer.unwrap(Effect.map(PublicConfig.read(Identity), Session.fixed)) }

export const Notes = Schema.Array(Schema.Struct({ id: Schema.Int, title: Schema.String }))
export class MyNotes extends Query.Service<MyNotes>()("notes/List", {
  success: Notes, error: Schema.String,
}) {}
export const queries = [Query.endpoint(MyNotes, { path: "/reads/notes", onTransportError: () => "Unavailable" })]

const title = Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" }))
const id = Schema.NumberFromString.check(Schema.isInt())
const result = { success: Schema.Boolean, error: Schema.String }

export const notes = Page.define({
  path: "/account/notes",
  query: () => Route.query(MyNotes, {}),
  actions: {
    create: FormAction.define({ ...result, input: Schema.Struct({ title }) }),
    edit: FormAction.define({ ...result, input: Schema.Struct({ id, title }) }),
    remove: FormAction.define({ ...result, input: Schema.Struct({ id }) }),
  },
  view: (page, { el }) => el("section", {},
    el("h1", {}, "Notes"),
    el("form", { method: "post" },
      el("input", { name: "title", "aria-label": "New title" }),
      el("button", { ...page.intent("create"), ref: Form.resetOnSuccess() }, "Create")),
    ...page.data.map(note => el("form", { method: "post" },
      el("h2", {}, note.title),
      el("input", { type: "hidden", name: "id", value: String(note.id) }),
      el("input", { name: "title", value: note.title, "aria-label": "Title" }),
      el("button", page.intent("edit"), "Edit"),
      el("button", page.intent("remove"), "Delete")))),
})

const account = App.layout({
  path: "/account",
  pages: [notes],
  view: (_, { el, outlet }) =>
    el("section", {}, el("header", {}, "My account"), outlet()),
})

export const app = App.define({ pages: [account] })
