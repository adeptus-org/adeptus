import { Effect, Schema, SubscriptionRef } from "effect"
import { expectTypeOf } from "vitest"
import { ActionStatus, FormAction, Route } from "../../src"
import { Page, RouterStatus, type RouterStatusShape, type ViewTools } from "../../src/web"

const editor = Route.define({
  id: "editor",
  actions: ({ action }) => ({
    save: action({ run: () => Effect.succeed({ id: 42 }) }),
    remove: action({ run: () => Effect.succeed(true) }),
  }),
})

declare const status: RouterStatusShape
const saved = SubscriptionRef.getUnsafe(status.action(editor, "save"))
const removed = SubscriptionRef.getUnsafe(status.action(editor, "remove"))
expectTypeOf(saved).toEqualTypeOf<ActionStatus<{ id: number }, never>>()
expectTypeOf(removed).toEqualTypeOf<ActionStatus<boolean, never>>()
// @ts-expect-error The selected route has no action named archive.
status.action(editor, "archive")
// @ts-expect-error An intent on its own cannot guarantee a particular result.
status.action("save")
if (saved._tag === "Succeeded") {
  expectTypeOf(saved.result.id).toEqualTypeOf<number>()
  // @ts-expect-error The codec does not give the view this field.
  saved.result.title
}

const Status = ActionStatus(Schema.FiniteFromString, Schema.String)
expectTypeOf<typeof Status.Type>().toEqualTypeOf<ActionStatus<number, string>>()
expectTypeOf<typeof Status.cases.Succeeded.Encoded.result>().toEqualTypeOf<string>()
expectTypeOf(Status.cases.Succeeded.fields.result).toEqualTypeOf(Schema.FiniteFromString)

declare const tools: ViewTools
tools.actionState(editor, "save", (state) => {
  if (state._tag === "Succeeded") expectTypeOf(state.result.id).toEqualTypeOf<number>()
})
// @ts-expect-error The same contract governs element refs and components.
tools.actionState(editor, "archive", () => {})

const profile = Page.define({
  path: "/profile",
  actions: {
    rename: FormAction.define({
      input: Schema.Struct({ name: Schema.String }),
      success: Schema.Boolean,
      error: Schema.String,
    }),
  },
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    ui.el("form", {}, ui.el("button", page.intent("rename"), "Save"), Feedback(ui, {})),
})
const Feedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(profile, "rename") }),
  },
  (_, __, ui, { action }) => {
    if (action._tag === "Succeeded") expectTypeOf(action.result).toEqualTypeOf<boolean>()
    // The form's declared error, without the request that did not come back (that is Failed).
    if (action._tag === "Refused") expectTypeOf(action.error).toEqualTypeOf<string>()
    if (action._tag === "Invalid")
      expectTypeOf(action.issues.map((issue) => issue.message)).toEqualTypeOf<Array<string>>()
    return ui.el("p", {}, action._tag)
  },
)

// A component the page draws follows the page's form by its contract: neither names the
// other's type, so the page's view needs no annotation and a helper may read the status.
const retitle = FormAction.define({
  input: Schema.Struct({ title: Schema.String }),
  success: Schema.FiniteFromString,
  error: Schema.String,
})
const message = (action: ActionStatus<number, string>) =>
  action._tag === "Succeeded" ? `Saved as ${action.result}` : action._tag === "Pending" ? "Saving…" : ""
const Saved = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.form(retitle) }),
  },
  (_props: {}, _services, ui, { action }) => {
    // The contract types both the result and the refusal.
    expectTypeOf(action).toEqualTypeOf<ActionStatus<number, string>>()
    return ui.el("p", { role: "status" }, message(action))
  },
)
export const titled = Page.define({
  path: "/titled",
  actions: { retitle },
  view: (page, ui) => ui.el("form", { method: "post" }, ui.el("button", page.intent("retitle"), "Save"), Saved(ui, {})),
})
expectTypeOf(SubscriptionRef.getUnsafe(status.form(retitle))).toEqualTypeOf<ActionStatus<number, string>>()
// @ts-expect-error A form is followed by its FormAction contract, not by an intent's name.
status.form("retitle")
