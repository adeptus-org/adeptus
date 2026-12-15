// A form with no server binding answers its native POST with 404. The generated entry
// refuses to start with one instead, naming the page and the intent.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction } from "../../src"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"

const form = FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.Never })
const editor = Page.define({
  path: "/books/edit",
  actions: { save: form, remove: form },
  view: (_, ui) => ui.el("form", {}),
})
const books = App.layout({ path: "/books", pages: [editor], view: (_, ui) => ui.outlet() })
const app = App.define({ pages: [books] })
const save = ServerActions.bind(editor, "save", () => Effect.succeed(true))
const remove = ServerActions.bind(editor, "remove", () => Effect.succeed(true))

it("refuses an entry whose form has no binding, inside layouts too", () => {
  expect(() => createServerEntry(app, { actions: [save], requireEveryForm: true })).toThrow(
    expect.objectContaining({
      _tag: "InvalidDeclaration",
      reason: "missing-handler",
      subject: "the form remove of /books/edit",
    }),
  )
  expect(() => createServerEntry(app, { actions: [save, remove], requireEveryForm: true })).not.toThrow()
  // A hand-written entry may still expose a subset.
  expect(() => createServerEntry(app, { actions: [save] })).not.toThrow()
})
