import { Effect, Schema } from "effect"
import { expectTypeOf } from "vite-plus/test"
import { FormAction } from "../../src"
import { ServerActions } from "../../src/server"
import { Page } from "../../src/web"

const create = FormAction.define({
  input: Schema.Struct({}),
  success: Schema.Struct({ id: Schema.NumberFromString }),
  error: Schema.String,
})
const remove = FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.Never })
const page = Page.define({ path: "/", actions: { create, remove }, view: (_, ui) => ui.el("form", {}) })
const handlers = { create: () => Effect.succeed({ id: 42 }), remove: () => Effect.succeed(true) }

ServerActions.forPage(page, handlers, {
  create: {
    redirect: (result) => {
      expectTypeOf(result.id).toEqualTypeOf<number>()
      return "/issues/" + result.id
    },
  },
  remove: { redirect: "/" },
})
ServerActions.service(page, {
  remove: {
    redirect: (removed) => {
      expectTypeOf(removed).toEqualTypeOf<boolean>()
      return removed ? "/" : "/edit"
    },
  },
})
ServerActions.bind(page, "create", handlers.create, { redirect: (created) => "/issues/" + created.id })
ServerActions.forPage(page, handlers, {
  // @ts-expect-error The callback receives the decoded success, not its encoded string.
  create: { redirect: (result: { id: string }) => result.id },
  // @ts-expect-error The remove action returns a boolean.
  remove: { redirect: (result) => result.id },
})
