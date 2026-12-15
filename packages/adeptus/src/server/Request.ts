import { Boolean as Bool, Cause, Context, Effect, Fiber, identity, Option } from "effect"
import { aborted } from "../core/effect/signals"
import type { Stopped } from "../core/route/Branch"
import { Loads } from "../core/loads/Loads"
import * as Store from "../core/store/Store"

/** The current HTTP request, available to guards and loaders during a server operation.
 *
 * @since 0.1.0
 * @category Server
 */
export const CurrentRequest = /*#__PURE__*/ Context.Reference<Option.Option<Request>>("adeptus/ServerRequest", {
  defaultValue: () => Option.none(),
})

export { aborted }

/** Only a typed guard refusal is an access denial. Layer failures and
 * defects stay server-side, with the same status for documents and forms. */
export const accessDenied = ({ phase, cause }: Extract<Stopped, { _tag: "Refused" }>) =>
  phase === "guard" && Cause.hasFails(cause) && !Cause.hasDies(cause)

/** Runs a complete data or action response with a private cache that keeps nothing,
 * and loads of its own. A reader can lend its services to a load's fiber. Interrupt
 * both before the request Layers close. */
export const withRequest = <A, E, R>(
  request: Request,
  work: Effect.Effect<A, E, R>,
  awaitResult: (result: Effect.Effect<A, E>) => Effect.Effect<A, E> = identity,
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const loads = yield* Loads
      // Register cleanup before an interruption can reach the parent of this fiber.
      const operation = yield* Effect.forkChild(restore(Effect.scoped(work)))
      return yield* restore(awaitResult(Fiber.join(operation))).pipe(
        Effect.onInterrupt(() =>
          Effect.all([Fiber.interrupt(operation), loads.interruptLoads], { concurrency: "unbounded", discard: true }),
        ),
      )
    }),
  ).pipe(Effect.provide(Store.none, { local: true }), Effect.provideService(CurrentRequest, Option.some(request)))

/** A standalone Web handler owns its disconnect listener. HttpRouter supplies
 * this interruption itself, including the client's abort annotation. */
export const runRequest = <A, E, R>(request: Request, work: Effect.Effect<A, E, R>) =>
  Effect.suspend(() =>
    Bool.match(request.signal.aborted, {
      onTrue: () => Effect.interrupt,
      onFalse: () =>
        withRequest(request, work, (result) =>
          Effect.raceFirst(result, Effect.andThen(aborted(request.signal), Effect.interrupt)),
        ),
    }),
  )

/** An interruption stays one: only what else went wrong is `otherwise`'s. */
export const unlessInterrupted =
  <A, E, R>(otherwise: (cause: Cause.Cause<unknown>) => Effect.Effect<A, E, R>) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<A, E, R> =>
    Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => Effect.interrupt, onFalse: () => otherwise(cause) })
