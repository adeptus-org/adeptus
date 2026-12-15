import { Effect, Fiber, FiberHandle, FiberSet } from "effect"
import { detached } from "../core/effect/services"
import type { Decision, NavigationHandler, NavigationRequest } from "../core/Navigation"

/** Calls `stop` when the signal aborts, or at once if it already has (no event will
 * say so). Gives how to stop listening. */
export const whenAborted = (signal: AbortSignal, stop: () => void) => {
  signal.addEventListener("abort", stop, { once: true })
  if (signal.aborted) stop()
  return () => signal.removeEventListener("abort", stop)
}

/**
 * One navigation at a time: runs each request in a fiber of a `FiberHandle`, which
 * interrupts the one before it, so the latest intention wins. What it starts from a
 * callback of the history runs in the scope's own runtime, and ends with it.
 */
export const makeRunner = /*#__PURE__*/ Effect.fnUntraced(function* (handler: NavigationHandler) {
  const handle = yield* FiberHandle.make<Decision, never>()
  // Detached from the span they are made under: each navigation starts its own trace.
  const decide = yield* detached(FiberHandle.runtime(handle)<never>())
  const fork = yield* detached(FiberSet.makeRuntime<never>())
  // Install the fiber in the handle before a guard can synchronously start its successor.
  const start = (request: NavigationRequest): Fiber.Fiber<Decision> =>
    decide(
      Effect.andThen(Effect.yieldNow, () => handler.decide(request)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => handler.dropped(request))),
      ),
    )

  return {
    start,
    interruptOn: (signal: AbortSignal, fiber: Fiber.Fiber<Decision>) => {
      fiber.addObserver(whenAborted(signal, () => void fork(Fiber.interrupt(fiber))))
    },
    cancel: () => fork(FiberHandle.clear(handle)),
    fork: <A, E>(effect: Effect.Effect<A, E>, options?: Effect.RunOptions): Fiber.Fiber<A, E> => fork(effect, options),
  }
})

export type Runner = Effect.Success<ReturnType<typeof makeRunner>>
