import { Effect, Layer, Schema } from "effect"
import { FormAction, Query, Route, Session } from "@adeptus/core"
import { App, Form, Page, PublicConfig, RouterStatus } from "@adeptus/core/web"

export class Identity extends PublicConfig.Service<Identity>()("notes/Identity", Schema.String) {}
export const client = { session: Layer.unwrap(Effect.map(PublicConfig.read(Identity), Session.fixed)) }

export const Notes = Schema.Array(Schema.Struct({ id: Schema.Int, title: Schema.String }))
// A read without an account is a 401, for the page and the data endpoint alike.
export class MyNotes extends Query.Service<MyNotes>()("notes/List", {
  success: Notes,
  error: Schema.Union([Schema.Literal("Sign in").annotate({ httpApiStatus: 401 }), Schema.String]),
}) {}
export const queries = [Query.endpoint(MyNotes, { path: "/reads/notes", onTransportError: () => "Unavailable" })]

const title = Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" }))
const id = Schema.NumberFromString.check(Schema.isInt())
// A write the account may not make is refused with 403.
const result = { success: Schema.Boolean, error: Schema.String.annotate({ httpApiStatus: 403 }) }
const create = FormAction.define({ ...result, input: Schema.Struct({ title }) })

// The new title follows its own form: a refused title is marked and says why, also on
// the page the server draws again for a form sent without JavaScript.
const NewTitle = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ action: status.form(create) }) },
  (_props: {}, _services, { el }, { action }) => {
    const field = Form.field(action, { name: "title", id: "new-title" })
    return el(
      "span",
      {},
      el("input", { ...field.control, "aria-label": "New title" }),
      el("span", { id: field.messageId, hidden: !field.invalid }, field.issues.map((issue) => issue.message).join(" ")),
    )
  },
)

export const notes = Page.define({
  path: "/account/notes",
  query: () => Route.query(MyNotes, {}),
  actions: {
    create,
    edit: FormAction.define({ ...result, input: Schema.Struct({ id, title }) }),
    remove: FormAction.define({ ...result, input: Schema.Struct({ id }) }),
  },
  view: (page, ui) =>
    ui.el(
      "section",
      {},
      ui.el("h1", {}, "Notes"),
      ui.el(
        "form",
        { method: "post" },
        NewTitle(ui, {}),
        ui.el("button", { ...page.intent("create"), ref: Form.resetOnSuccess() }, "Create"),
      ),
      ...page.data.map((note) =>
        ui.el(
          "form",
          { method: "post" },
          ui.el("h2", {}, note.title),
          ui.el("input", { type: "hidden", name: "id", value: String(note.id) }),
          ui.el("input", { name: "title", value: note.title, "aria-label": "Title" }),
          ui.el("button", page.intent("edit"), "Edit"),
          ui.el("button", page.intent("remove"), "Delete"),
        ),
      ),
    ),
})

const account = App.layout({
  path: "/account",
  pages: [notes],
  view: (_, { el, outlet }) => el("section", {}, el("header", {}, "My account"), outlet()),
})

export const app = App.define({ pages: [account] })
