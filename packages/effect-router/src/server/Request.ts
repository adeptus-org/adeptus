import { Boolean as Bool, Cause, Context, Effect, Fiber, Option } from "effect"
import { Loads } from "../core/loads/Loads"
import * as Store from "../core/store/Store"

/** The current HTTP request, available to guards and loaders during a server operation. */
export const CurrentRequest = Context.Reference<Option.Option<Request>>("effect-router/ServerRequest", { defaultValue: () => Option.none() })

/** Once the request is aborted: at once if it already was. */
export const aborted = (signal: AbortSignal) => Effect.callback<void>((resume) => {
  const abort = () => resume(Effect.void)
  if (signal.aborted) return abort()
  signal.addEventListener("abort", abort, { once: true })
  return Effect.sync(() => signal.removeEventListener("abort", abort))
})

/** Runs a complete data or action response with a private cache that keeps nothing,
 * and loads of its own. A reader can lend its services to a load's fiber. Interrupt
 * both before the request Layers close. */
export const runRequest = <A, E, R>(request: Request, work: Effect.Effect<A, E, R>) =>
  Effect.uninterruptibleMask(restore => Effect.gen(function*() {
    if (request.signal.aborted) return yield* Effect.interrupt
    const loads = yield* Loads
    // Register cleanup before an interruption can reach the parent of this fiber.
    const operation = yield* Effect.forkChild(restore(Effect.scoped(work)))
    const disconnect = Effect.andThen(aborted(request.signal), Effect.interrupt)
    return yield* restore(Effect.raceFirst(Fiber.join(operation), disconnect)).pipe(
      Effect.onInterrupt(() => Effect.all([Fiber.interrupt(operation), loads.interruptLoads], { concurrency: "unbounded", discard: true })),
    )
  })).pipe(
    Effect.provide(Store.none, { local: true }),
    Effect.provideService(CurrentRequest, Option.some(request)),
  )

/** An interruption stays one: only what else went wrong is `otherwise`'s. */
export const unlessInterrupted = <A, E, R>(otherwise: (cause: Cause.Cause<unknown>) => Effect.Effect<A, E, R>) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<A, E, R> =>
    Bool.match(Cause.hasInterruptsOnly(cause), { onTrue: () => Effect.interrupt, onFalse: () => otherwise(cause) })
