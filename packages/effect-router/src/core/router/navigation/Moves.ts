import { Context, Effect, Layer } from "effect"
import { NavigationAborted } from "../../errors"
import { Navigation } from "../../../navigation/Navigation"
import type { RouterInfo } from "../../../navigation/Navigation"
import { address } from "../reads/Addresses"
import type { Committed } from "../screen/State"
import { HistoryWork } from "./HistoryWork"
import { NavigationOperations } from "./Operations"

// What the router asks the history to move to: a navigation it will decide, or a
// fragment of the screen on display, which it never decides.

export const make = Effect.fnUntraced(function*() {
  const { fork } = yield* HistoryWork
  const { abortAttempt } = yield* NavigationOperations
  const backend = yield* Navigation

  /** Starts a navigation the history hands back to be decided. One it aborts is told. */
  const navigateBackend = (url: URL, history: "push" | "replace", info: RouterInfo) =>
    backend.navigate(url.href, { history, info, onAbort: () => fork(abortAttempt(info, address(url))) })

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

/** What the router asks the history to move to. */
export class HistoryMoves extends Context.Service<HistoryMoves, Moves>()("effect-router/router/HistoryMoves") {}

export const layer = Layer.effect(HistoryMoves, make())
