import { Boolean as Bool, Cause, Effect } from "effect"

// What the router does behind a screen: nobody waits for its fiber, so its failure is
// logged where a navigation would have failed.

// Background listeners must remain subscribed after a failed DOM update. A
// commit itself still propagates the renderer failure to its navigation.
export const reportDrawFailure = (cause: Cause.Cause<never>) =>
  Bool.match(Cause.hasInterruptsOnly(cause), {
    onTrue: () => Effect.failCause(cause),
    onFalse: () => Effect.logError("Background screen update failed", cause),
  })
/** What the router does behind a screen has no navigation to fail, and nobody
 * waits for its fiber: its failure is logged. An interruption stays one. */
export const reportBackground = (message: string) => (cause: Cause.Cause<unknown>) =>
  Bool.match(Cause.hasInterruptsOnly(cause), {
    onTrue: () => Effect.interrupt,
    onFalse: () => Effect.logError(message, cause),
  })
/** A load behind a screen that fails leaves the screen as it is: said in the log. */
export const keepShown = /*#__PURE__*/ Effect.ignore({
  log: "Warn",
  message: "A screen's data could not be loaded again behind it",
})
