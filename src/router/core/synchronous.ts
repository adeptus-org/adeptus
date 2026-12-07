import { Cause, Effect, Exit, Option, Result } from "effect"

/** The fiber an effect left waiting when it was run synchronously, if it did. */
const leftWaiting = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.match(exit, {
    onSuccess: () => Option.none(),
    onFailure: (cause) => Option.filter(Result.getSuccess(Cause.findDefect(cause)), Cause.isAsyncFiberError),
  })

/** A synchronous caller cannot wait for a codec. Cancel its async continuation
 * before handing the exit back to the public key or href adapter. */
export const synchronousExit = <A, E>(effect: Effect.Effect<A, E>): Exit.Exit<A, E> => {
  const exit = Effect.runSyncExit(effect)
  for (const waiting of Option.toArray(leftWaiting(exit))) waiting.fiber.interruptUnsafe()
  return exit
}
