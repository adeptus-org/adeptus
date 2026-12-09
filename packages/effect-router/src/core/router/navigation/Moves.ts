import { Effect } from "effect"
import { NavigationAborted } from "../../errors"
import { Navigation } from "../../../navigation/Navigation"
import type { RouterInfo } from "../../../navigation/Navigation"
import { address } from "../reads/Addresses"
import type { Operations } from "./Operations"
import type { Committed } from "../screen/State"

// What the router asks the history to move to: a navigation it will decide, or a
// fragment of the screen on display, which it never decides.

export const make = Effect.fnUntraced(function*(deps: {
  /** Runs what the history starts from its own callbacks. */
  readonly fork: <A, E>(effect: Effect.Effect<A, E>) => unknown
  readonly abortAttempt: Operations["abortAttempt"]
}) {
  const backend = yield* Navigation

  /** Starts a navigation the history hands back to be decided. One it aborts is told. */
  const navigateBackend = (url: URL, history: "push" | "replace", info: RouterInfo) =>
    backend.navigate(url.href, { history, info, onAbort: () => deps.fork(deps.abortAttempt(info, address(url))) })

  /** Moves to a fragment of the screen on display: committed once the history has it. */
  const navigateFragment = (url: URL, history: "push" | "replace"): Effect.Effect<Committed, NavigationAborted> =>
    Effect.suspend(() => {
      const href = address(url)
      const outcome: Committed = { _tag: "Committed", href }
      return backend.navigate(url.href, { history, info: {} }).committed.pipe(
        Effect.mapError(() => new NavigationAborted({ href })),
        Effect.as(outcome),
      )
    })

  return { navigateBackend, navigateFragment }
})

export type Moves = Effect.Success<ReturnType<typeof make>>
