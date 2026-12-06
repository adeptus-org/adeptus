import { Cause, Effect, Exit, Result } from "effect"

/** A synchronous caller cannot wait for a codec. Cancel its async continuation
 * before handing the exit back to the public key or href adapter. */
export const synchronousExit = <A, E>(effect: Effect.Effect<A, E>): Exit.Exit<A, E> => {
  const exit = Effect.runSyncExit(effect)
  if (Exit.isFailure(exit)) {
    const defect = Cause.findDefect(exit.cause)
    if (Result.isSuccess(defect) && Cause.isAsyncFiberError(defect.success)) defect.success.fiber.interruptUnsafe()
  }
  return exit
}
