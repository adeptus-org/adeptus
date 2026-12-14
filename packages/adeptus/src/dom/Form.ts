import { Effect, MutableRef, Option } from "effect"
import { constVoid } from "effect/Function"
import type { FormFields } from "../core/route/Actions"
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
 * keeps its values by default. Controlled editors own their state in on.reset. */
export const resetOnSuccess = ref<HTMLButtonElement | HTMLInputElement>()((button, tools, lifetime) =>
  Effect.sync(() => {
    const pending = MutableRef.make(Option.none<ReturnType<typeof watch>>())
    tools.submitState(button, state => {
      const next = SubmitStatus.matchOrElse(state, {
        Pending: ({ input }) => Option.map(Option.fromNullishOr(button.form), form => watch(form, input, lifetime)),
      }, Option.none)
      const previous = MutableRef.getAndSet(pending, next)
      Option.flatMap(previous, finish => finish(state)).pipe(
        Option.filter(form => button.form === form),
        Option.match({
          onNone: constVoid,
          // A control named "reset" may shadow the method on the form.
          onSome: form => tools.document.defaultView?.HTMLFormElement.prototype.reset.call(form),
        }),
      )
    })
  }))
