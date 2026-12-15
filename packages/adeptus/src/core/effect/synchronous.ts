import { Cause, Effect, Exit, Option, Result } from "effect"

/** The fiber a cause says was left waiting, if the effect was run synchronously and
 * needed something asynchronous. */
const leftWaiting = <E>(cause: Cause.Cause<E>) =>
  Option.filter(Result.getSuccess(Cause.findDefect(cause)), Cause.isAsyncFiberError)

/** A synchronous caller cannot wait for a codec. Cancel its async continuation
 * before handing the exit back to the public key or href adapter. */
export const synchronousExit = <A, E>(effect: Effect.Effect<A, E>): Exit.Exit<A, E> => {
  const exit = Effect.runSyncExit(effect)
  const waiting = Option.flatMap(Exit.getCause(exit), leftWaiting)
  if (Option.isSome(waiting)) waiting.value.fiber.interruptUnsafe()
  return exit
}

/** What an effect gives at once, for a caller that cannot wait (a DOM callback, a view
 * read while it is drawn): `otherwise` when it fails, or would have to wait. */
export const synchronously = <A>(effect: Effect.Effect<A>, otherwise: () => A): A =>
  Exit.match(synchronousExit(effect), { onSuccess: (value: A) => value, onFailure: otherwise })

/** A synchronous run as a Result: the effect's own error as it is, and anything else
 * (a defect; an effect left waiting is one) as what `otherwise` makes of it. */
export const synchronousResult = <A, E, X>(
  effect: Effect.Effect<A, E>,
  otherwise: (cause: Cause.Cause<E>, asynchronous: boolean) => X,
): Result.Result<A, E | X> =>
  Exit.match(synchronousExit(effect), {
    onSuccess: (value): Result.Result<A, E | X> => Result.succeed(value),
    onFailure: (cause): Result.Result<A, E | X> =>
      Result.fail(
        Option.getOrElse(Cause.findErrorOption(cause), (): E | X =>
          otherwise(cause, Option.isSome(leftWaiting(cause))),
        ),
      ),
  })
