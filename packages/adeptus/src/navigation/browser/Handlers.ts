import { Boolean as Bool, Cause, Effect, Exit, Fiber } from "effect"
import type { NavigationCancelled } from "../../core/Navigation"

// The bridge to the browser's handlers and listeners.

/** A signal that never aborts: what a handler nobody stops is tied to. */
const unaborted = new AbortController().signal

const cancelled = () => new DOMException("The navigation was cancelled", "AbortError")

/** What a handler's Promise rejects with: an `AbortError` for a navigation that was
 * cancelled or interrupted, or the defect itself. The `AbortError` is made where
 * nothing reaches the cause: the browser can keep a rejected navigation's event, and
 * an error's stack keeps the functions it was made in, with what they hold. */
const rejection = (cause: Cause.Cause<NavigationCancelled>): unknown => {
  if (Cause.hasInterruptsOnly(cause) || Cause.hasFails(cause)) return cancelled()
  return Cause.squash(cause)
}

/** How a handler's effect ended: as it said, or interrupted before it could. */
const settled = <E>(exit: Exit.Exit<Exit.Exit<void, E>>): Exit.Exit<void, E> =>
  Exit.match(exit, { onSuccess: (ended) => ended, onFailure: (cause) => Exit.failCause(cause) })

/**
 * The one place an Effect becomes the Promise the Navigation API asks a handler
 * (`precommitHandler`, `handler`) for. The Effect runs in a fiber of the router's
 * scope, tied to the event's `signal`: aborted (the user pressed Stop, another
 * navigation started), the fiber is interrupted; aborted already, the Effect never
 * starts. Its success lets the navigation go on. Its expected failure
 * (`NavigationCancelled`), or its interruption, rejects with an `AbortError`: how a
 * handler tells the browser to cancel. A defect rejects with the defect itself, so
 * the browser reports it as it is. Nothing else in the router rejects to speak to
 * the browser.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const handlerOf =
  (fork: <A, E>(effect: Effect.Effect<A, E>, options?: Effect.RunOptions) => Fiber.Fiber<A, E>) =>
  (effect: Effect.Effect<void, NavigationCancelled>, signal: AbortSignal = unaborted) =>
  (): Promise<void> =>
    Bool.match(signal.aborted, {
      onTrue: () => Promise.reject(cancelled()),
      onFalse: () =>
        // The fiber succeeds with the effect's Exit: the runner's set keeps the first
        // failure of its fibers for good, and a cancelled navigation's error would keep,
        // through its stack, what the handler held (the request, its source element).
        Effect.runPromise(Fiber.await(fork(Effect.exit(effect), { signal }))).then((exit) =>
          Exit.match(settled(exit), {
            onSuccess: () => undefined,
            onFailure: (cause) => Promise.reject(rejection(cause)),
          }),
        ),
    })

/** A DOM event listener for as long as the scope lasts. */
export const listening = <K extends keyof NavigationEventMap>(
  target: typeof globalThis.navigation,
  type: K,
  listener: (event: NavigationEventMap[K]) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener(type, listener)),
    () => Effect.sync(() => target.removeEventListener(type, listener)),
  )

/** A window's event listener for as long as the scope lasts. */
export const listeningIn = <K extends keyof WindowEventMap>(
  target: Window,
  type: K,
  listener: (event: WindowEventMap[K]) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener(type, listener)),
    () => Effect.sync(() => target.removeEventListener(type, listener)),
  )
