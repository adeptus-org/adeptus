import { Match, Option } from "effect"
import type { ActionStatus, LinkStatus } from "../../core/route/Route"
import { LinkState } from "../../core/router/screen/State"
import type { ActionRun, ActionRunStatus, RouterState } from "../../core/router/screen/State"
import { isForm, isSubmitter } from "../../renderer/Nodes"
import type { SubmitStatus } from "../../renderer/view/View"

// How the router's state is said to a view: a run of an action, a link, the page shown.

type Run = typeof ActionRun.Type

type Shown = ActionStatus<unknown>

const idle: Shown = { _tag: "Idle" }

/** What became of a run that ended in error: its fields refused by the input schema, a
 * refusal of the action's own, or a failure with only a message to tell. */
const ended = (input: Run["input"], error: Run["error"]): Shown =>
  Option.match(Option.fromNullOr(error), {
    onNone: (): Shown => ({ _tag: "Failed", input, message: "" }),
    onSome: (error) =>
      Match.value(error).pipe(
        Match.tag("InvalidActionInput", ({ issues }): Shown => ({ _tag: "Invalid", input, issues })),
        Match.tag("ActionFailed", (refused): Shown => ({ _tag: "Refused", input, error: refused.error })),
        Match.orElse(({ message }): Shown => ({ _tag: "Failed", input, message })),
      ),
  })

/** What a run says to who shows it, by its status: its fields while it runs or once it
 * succeeded, and what became of it when it did not. */
const runShown: { readonly [S in ActionRunStatus]: (run: Run) => Shown } = {
  pending: (run) => ({ _tag: "Pending", input: run.input }),
  error: (run) => ended(run.input, run.error),
  done: (run) => ({ _tag: "Succeeded", input: run.input, result: run.result }),
}

export const actionStatus = (run: Option.Option<Run>): Shown =>
  Option.match(run, { onNone: () => idle, onSome: (found) => runShown[found.status](found) })

/**
 * Sends a form again as it was sent: with the same button (`form.requestSubmit(button)`),
 * or the form itself when nothing submitted it. What a failed action's retry does.
 * False when the element is no longer in a form of the document.
 *
 * @since 0.1.0
 * @category Forms
 */
export const resubmit = (source: Element): boolean =>
  Option.liftPredicate(source, (element) => element.isConnected).pipe(
    Option.flatMap(sending),
    Option.match({
      onNone: () => false,
      onSome: (send) => {
        send()
        return true
      },
    }),
  )

/** How an element sends its form again: a form sends itself, what submits one sends
 * its form with itself as the submitter, anything else sends nothing. */
const sending = (source: Element): Option.Option<() => void> =>
  Option.firstSomeOf([
    Option.map(Option.liftPredicate(source, isForm), (form) => () => form.requestSubmit()),
    Option.liftPredicate(source, isSubmitter).pipe(
      Option.flatMap((submitter) =>
        Option.map(Option.fromNullishOr(submitter.form), (form) => () => form.requestSubmit(submitter)),
      ),
    ),
  ])

/** What an element is told of what it sent: the same, and, when it failed, how to
 * send it again. */
export const submitStatus = (shown: Shown, element: Element): SubmitStatus =>
  Match.valueTags(shown, {
    Idle: (idle): SubmitStatus => idle,
    Pending: (pending): SubmitStatus => pending,
    Succeeded: (succeeded): SubmitStatus => succeeded,
    Invalid: (invalid): SubmitStatus => invalid,
    Refused: (refused): SubmitStatus => ({ ...refused, retry: () => void resubmit(element) }),
    Failed: (failed): SubmitStatus => ({ ...failed, retry: () => void resubmit(element) }),
  })

/** How a link is doing, as a view is told: of a failed one, what to tell. */
export const linkStatus = (found: typeof LinkState.Type): LinkStatus =>
  LinkState.match(found, {
    Idle: (): LinkStatus => ({ _tag: "Idle" }),
    Loading: (): LinkStatus => ({ _tag: "Loading" }),
    Failed: ({ error }): LinkStatus => ({ _tag: "Failed", message: error.message }),
  })

/** The screen the router shows, as its schema has it. */
export type ScreenShown = (typeof RouterState.Type)["screen"]
