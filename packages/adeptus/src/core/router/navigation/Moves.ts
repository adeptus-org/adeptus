import { Context, Effect } from "effect"
import { NavigationAborted } from "../../errors"
import { Navigation, navigateOptions, RouterInfo } from "../../Navigation"
import type { Started } from "../../Navigation"
import { address } from "../reads/Addresses"
import type { Committed } from "../screen/State"
import { NavigationOperations } from "./Operations"
import * as Wiring from "../../effect/Wiring"

// What the router asks the history to move to: a navigation it will decide, or a
// fragment of the screen on display, which it never decides.

/** What the router asks the history to move to. */
export interface Moves {
  /** Starts a navigation the history hands back to be decided, with what started it if
   * that is known. One it aborts is told. */
  readonly navigateBackend: (
    url: URL,
    history: "auto" | "push" | "replace",
    info: RouterInfo,
    source?: unknown,
  ) => Effect.Effect<Started>
  /** Moves to a fragment of the screen on display: committed once the history has it. */
  readonly navigateFragment: (
    url: URL,
    history: "auto" | "push" | "replace",
  ) => Effect.Effect<Committed, NavigationAborted>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { abortAttempt } = yield* NavigationOperations
  const backend = yield* Navigation

  /** Starts a navigation the history hands back to be decided. One it aborts is told. */
  const navigateBackend = (url: URL, history: "auto" | "push" | "replace", info: RouterInfo, source?: unknown) =>
    backend.navigate(url.href, navigateOptions(history, info, { onAbort: abortAttempt(info, address(url)), source }))

  /** Moves to a fragment of the screen on display: committed once the history has it. */
  const navigateFragment = (
    url: URL,
    history: "auto" | "push" | "replace",
  ): Effect.Effect<Committed, NavigationAborted> =>
    Effect.suspend(() => {
      const href = address(url)
      const outcome: Committed = { _tag: "Committed", href }
      return backend.navigate(url.href, navigateOptions(history, RouterInfo.make({}))).pipe(
        Effect.flatMap((started) => started.committed),
        Effect.mapError(() => new NavigationAborted({ href })),
        Effect.as(outcome),
      )
    })

  return HistoryMoves.of({ navigateBackend, navigateFragment })
})

/** What the router asks the history to move to. */
export class HistoryMoves extends /*#__PURE__*/ Context.Service<HistoryMoves, Moves>()("adeptus/router/HistoryMoves") {}

export const piece = /*#__PURE__*/ Wiring.piece(HistoryMoves, make())

/** The piece made alone, as a Layer. */
export const layer = /*#__PURE__*/ Wiring.layer(piece)
