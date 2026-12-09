import { Effect, Exit, Fiber, Match, MutableRef, Option } from "effect"
import type { Attempt, Attempts, Held, Waiting } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
import type { Claims } from "./Envelope"
import { NavigationCancelled } from "../Navigation"
import type { Commit, Decision } from "../Navigation"
import type { Runner } from "../Runner"

// The native deferred commit: the browser holds the URL while the precommit handler
// decides, and its handler draws what was decided.

export const make = (deps: {
  readonly runner: Pick<Runner, "start">
  readonly handle: (effect: Effect.Effect<void, NavigationCancelled>, signal?: AbortSignal) => () => Promise<void>
  readonly claims: Pick<Claims, "claim">
  readonly attempts: Pick<Attempts, "owning">
  readonly keepPosition: () => void
  /** The handler that draws what was decided, with the event's drawing. */
  readonly commitHandler: (decided: Option.Option<Decision>, event: NavigateEvent, drawing: Drawing) => () => Promise<void>
}) =>
({ event, request, kind, resumed }: Held): void => {
  const decided = MutableRef.make(Option.none<Commit>())
  const owner = MutableRef.make(Option.none<Waiting>())
  const drawing = MutableRef.make(drawingOf(event))
  event.intercept({
    focusReset: "manual",
    scroll: "manual",
    precommitHandler: deps.handle(Effect.gen(function*() {
      deps.claims.claim(event)
      const attempt = Option.getOrElse(resumed, (): Attempt => ({ request, kind, fiber: deps.runner.start(request), drawing: drawingOf(event) }))
      MutableRef.set(drawing, attempt.drawing)
      const own = deps.attempts.owning(attempt, event.signal)
      MutableRef.set(owner, Option.some(own))
      // The attempt's own end stops the waiting. This handler's interruption does
      // not: that is the abort above, which leaves a turn for the next event.
      const exit = yield* Fiber.await(attempt.fiber)
      const refused = <E>(why: Effect.Effect<never, E>) => Effect.andThen(Effect.sync(own.detach), why)
      const commit = yield* Exit.match(exit, {
        onFailure: (cause) => refused(Effect.failCause(cause)),
        onSuccess: (decision) => Match.value(decision).pipe(
          Match.tag("Cancel", () => refused(Effect.fail(new NavigationCancelled()))),
          Match.tag("Commit", (commit) => Effect.succeed(commit)),
          Match.exhaustive,
        ),
      })
      MutableRef.set(decided, Option.some(commit))
      deps.keepPosition()
    }), event.signal),
    handler: () => {
      for (const own of Option.toArray(MutableRef.get(owner))) own.detach()
      return deps.commitHandler(MutableRef.get(decided), event, MutableRef.get(drawing))()
    },
  })
}
