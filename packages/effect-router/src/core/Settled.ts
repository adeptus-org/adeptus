import { Boolean as Bool, Data, Effect, Option } from "effect"

/**
 * An answer known before the end of a computation: a step that finds it ends the
 * computation with it, and `settled` hands it back as the computation's own. One way
 * out instead of an early `return` behind an `if` at every step.
 */
export class Settled<A> extends Data.TaggedError("Settled")<{ readonly value: A }> {}

/** Ends the computation with `value` when `done`; goes on otherwise. */
export const settleWhen = <A, E = never, R = never>(
  done: boolean, value: () => Effect.Effect<A, E, R>,
): Effect.Effect<void, E | Settled<A>, R> =>
  Bool.match(done, {
    onTrue: () => Effect.flatMap(Effect.suspend(value), (answer) => Effect.fail(new Settled({ value: answer }))),
    onFalse: () => Effect.void,
  })

/** What `option` holds; when it holds nothing, the computation ends with `value`. */
export const orSettle = <B, A, E = never, R = never>(
  option: Option.Option<B>, value: () => Effect.Effect<A, E, R>,
): Effect.Effect<B, E | Settled<A>, R> =>
  Option.match(option, {
    onSome: Effect.succeed,
    onNone: () => Effect.flatMap(Effect.suspend(value), (answer) => Effect.fail(new Settled({ value: answer }))),
  })

/** The computation's answer, settled early or at its end. */
export const settled = <A, E, R>(
  computation: Effect.Effect<A, E | Settled<A>, R>,
): Effect.Effect<A, Exclude<E, Settled<A>>, R> =>
  Effect.catchIf(
    computation,
    (failure): failure is Settled<A> => failure instanceof Settled,
    ({ value }) => Effect.succeed(value),
    (other) => Effect.fail(other),
  )
