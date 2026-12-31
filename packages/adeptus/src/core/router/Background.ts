import { Boolean as Bool, Cause, Context, Effect, Option } from "effect"

// What the router does behind a screen: nobody waits for its fiber, so its failure is
// logged where a navigation would have failed.

/** On the cause of a screen's failed drawing: puts the route's failure in the screen's
 * place. For whoever has no navigation or action to fail with it. */
export class FailedRedraw
  extends /*#__PURE__*/ Context.Service<FailedRedraw, Effect.Effect<void>>()("adeptus/router/FailedRedraw") {}
const failedRedraw = (cause: Cause.Cause<unknown>) => Context.getOption(Cause.annotations(cause), FailedRedraw)
/** Draws the failure of a screen that could not be drawn; nothing, for any other cause. */
export const replaceUndrawn = (cause: Cause.Cause<unknown>) => Option.getOrElse(failedRedraw(cause), () => Effect.void)

/** What the router does behind a screen has no navigation to fail, and nobody
 * waits for its fiber: its failure is logged, or drawn when it is the screen's own. An
 * interruption stays one. */
export const reportBackground = (message: string) => (cause: Cause.Cause<unknown>) =>
  Bool.match(Cause.hasInterruptsOnly(cause), {
    onTrue: () => Effect.interrupt,
    onFalse: () => Option.getOrElse(failedRedraw(cause), () => Effect.logError(message, cause)),
  })
/** A load behind a screen that fails leaves the screen as it is: said in the log. */
export const keepShown = /*#__PURE__*/ Effect.ignore({
  log: "Warn",
  message: "A screen's data could not be loaded again behind it",
})
