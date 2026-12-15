// A page whose forms are spread into an action callback has none ServerActions.forPage
// can see: its type error says to bind them with ServerActions.bind instead of "never".
import { Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { FormAction } from "../../src"
import { ServerActions } from "../../src/server"
import { Page } from "../../src/web"

const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const home = Page.define({
  path: "/",
  load: () => Effect.succeed("x"),
  actions: ({ action }) => ({ rename: action({ ...rename, optimistic: ({ data }) => data }) }),
  view: (page, ui) => ui.el("button", page.intent("rename"), page.data),
})

// @ts-expect-error The callback's forms are not the page's actions object.
ServerActions.forPage(home, { rename: () => Effect.succeed("Saved") })
type Asked = Parameters<typeof ServerActions.forPage<typeof home, {}>>[0]
expectTypeOf<Extract<keyof Asked, `${string}ServerActions.bind(page, intent, form, run)`>>().not.toBeNever()
ServerActions.bind(home, "rename", rename, ({ input }) => Effect.succeed(input.title))
