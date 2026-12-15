/**
 * Helpers for a form's controls: what its last submission says of each field
 * (`field`), and a submit button that restores the form's defaults once it saved
 * (`resetOnSuccess`).
 *
 * @since 0.1.0
 * @category Forms
 */

import { Effect, MutableRef, Option } from "effect"
import { issuesOf, type FieldIssue, type FormFields } from "../core/route/Actions"
import { ref } from "../renderer/template/Template"
import { SubmitStatus } from "../renderer/view/View"

/** Listen only while this submission is pending. A field can handle its own
 * event, so observe edits in capture before they reach the field. */
const watch = (form: HTMLFormElement, input: FormFields, lifetime: AbortSignal) => {
  const edits = new AbortController()
  const stop = () => edits.abort()
  const signal = AbortSignal.any([lifetime, edits.signal])
  form.addEventListener("input", stop, { signal, capture: true })
  form.addEventListener("change", stop, { signal, capture: true })
  return (state: SubmitStatus) => {
    // Cancellation can reveal a previous success. Only the matching run
    // shares the fields object captured when it started.
    const saved = state._tag === "Succeeded" && state.input === input
    const untouched = !signal.aborted
    stop()
    return Option.liftPredicate(form, () => saved && untouched)
  }
}

/** Opt one submit button into restoring native defaults on success. A form
 * keeps its values by default. Controlled editors own their state in on.reset.
 *
 * @since 0.1.0
 * @category Forms
 */
export const resetOnSuccess = ref<HTMLButtonElement | HTMLInputElement>()((button, tools, lifetime) =>
  Effect.sync(() => {
    const pending = MutableRef.make(Option.none<ReturnType<typeof watch>>())
    tools.submitState(button, (state) => {
      const next = SubmitStatus.matchOrElse(
        state,
        {
          Pending: ({ input }) => Option.map(Option.fromNullishOr(button.form), (form) => watch(form, input, lifetime)),
        },
        Option.none,
      )
      const previous = MutableRef.getAndSet(pending, next)
      const finished = Option.filter(
        Option.flatMap(previous, (finish) => finish(state)),
        (form) => button.form === form,
      )
      // A control named "reset" may shadow the method on the form.
      if (Option.isSome(finished)) tools.document.defaultView?.HTMLFormElement.prototype.reset.call(finished.value)
    })
  }),
)

/** What a submission's status says of its fields: only an invalid one has issues. */
type Shown =
  | { readonly _tag: "Invalid"; readonly issues: ReadonlyArray<FieldIssue> }
  | { readonly _tag: "Idle" | "Pending" | "Succeeded" | "Refused" | "Failed" }

/** The issues the status gives a field: none unless the fields were refused. */
const issuesIn = (status: Shown, name: string): ReadonlyArray<FieldIssue> =>
  status._tag === "Invalid" ? issuesOf(status.issues, name) : []

/**
 * One field of a form as the last submission left it: its issues (of an `Invalid`
 * status), the attributes of its control (`aria-invalid`, and `aria-describedby`
 * naming the element that says why), and that element's id. Spread `control` on the
 * input, and draw the issues in an element with `messageId` only when `invalid`.
 *
 * @since 0.2.0
 * @category Forms
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { FormAction } from "@adeptus/core"
 * import { Form, Page, RouterStatus } from "@adeptus/core/web"
 *
 * const rename = FormAction.define({
 *   input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })) }),
 *   success: Schema.String,
 *   error: Schema.String,
 * })
 *
 * export const TitleField = Page.component({
 *   uses: { status: RouterStatus },
 *   follows: ({ status }) => ({ run: status.form(rename) }),
 * }, (_, __, ui, { run }) => {
 *   const title = Form.field(run, { name: "title", id: "title" })
 *   return ui.el("div", {},
 *     ui.el("input", { ...title.control }),
 *     ui.when(title.invalid, () =>
 *       ui.el("span", { id: title.messageId }, title.issues.map((issue) => issue.message).join(" "))))
 * })
 * ```
 */
export const field = (status: Shown, control: { readonly name: string; readonly id: string }) => {
  const issues = issuesIn(status, control.name)
  const messageId = control.id + "-issues"
  const invalid = issues.length > 0
  return {
    invalid,
    issues,
    messageId,
    control: invalid ? { ...control, "aria-invalid": "true" as const, "aria-describedby": messageId } : { ...control },
  }
}
