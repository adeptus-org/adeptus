import { Option } from "effect"
import { ActionStatus } from "../../core/route/Route"
import type { LinkStatus } from "../../core/route/Route"
import { LinkState } from "../../core/router/screen/State"
import type { ActionRun, ActionRunStatus, RouterState } from "../../core/router/screen/State"
import { isForm, isSubmitter } from "../../renderer/Nodes"
import type { PageInfo, SubmitStatus } from "../../renderer/view/View"

// How the router's state is said to a view: a run of an action, a link, the page shown.

type Run = typeof ActionRun.Type

const idle: ActionStatus = { _tag: "Idle" }

/** What a run says to who shows it, by its status: its fields only while it runs,
 * what to tell only when it failed. One that ended well says nothing more. */
const runShown: { readonly [S in ActionRunStatus]: (run: Run) => ActionStatus } = {
  pending: (run) => ({ _tag: "Pending", input: run.input }),
  error: (run) => ({ _tag: "Failed", message: run.error?.message ?? "" }),
  done: () => idle,
}

export const actionStatus = (run: Option.Option<Run>): ActionStatus =>
  Option.match(run, { onNone: () => idle, onSome: (found) => runShown[found.status](found) })

/**
 * Sends a form again as it was sent: with the same button (`form.requestSubmit(button)`),
 * or the form itself when nothing submitted it. What a failed action's retry does.
 * False when the element is no longer in a form of the document.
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
      Option.flatMap((submitter) => Option.map(Option.fromNullishOr(submitter.form), (form) => () => form.requestSubmit(submitter))),
    ),
  ])

/** What an element is told of what it sent: the same, and, when it failed, how to
 * send it again. */
export const submitStatus = (shown: ActionStatus, element: Element): SubmitStatus =>
  ActionStatus.match(shown, {
    Idle: (idle): SubmitStatus => idle,
    Pending: (pending): SubmitStatus => pending,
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
export type ScreenShown = typeof RouterState.Type["screen"]

/** The page under the layouts, as a layout is told of it. */
export const pageInfo = (screen: ScreenShown): PageInfo => ({ routeId: screen.routeId, href: screen.href })
