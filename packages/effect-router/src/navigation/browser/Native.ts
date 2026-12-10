import { Context, Effect, Exit, Fiber, Layer, Match, MutableRef, Option } from "effect"
import type { Attempt, Held, Waiting } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import { NavigationCancelled } from "../Navigation"
import type { Commit } from "../Navigation"
import { HistoryRunner, ListenerInputs } from "./Inputs"
import { HeldAttempts } from "./Attempts"
import { ScrollPositions } from "./Scroll"
import { CommitDrawing } from "./CommitDrawing"

// The native deferred commit: the browser holds the URL while the precommit handler
// decides, and its handler draws what was decided.

export const make = Effect.fnUntraced(function*() {
  const { claims } = yield* ListenerInputs
  const { runner, handle } = yield* HistoryRunner
  const attempts = yield* HeldAttempts
  const { keepPosition } = yield* ScrollPositions
  const { commitHandler } = yield* CommitDrawing
  return ({ event, request, kind, resumed }: Held): void => {
  const decided = MutableRef.make(Option.none<Commit>())
  const owner = MutableRef.make(Option.none<Waiting>())
  const drawing = MutableRef.make(drawingOf(event))
  event.intercept({
    focusReset: "manual",
    scroll: "manual",
    precommitHandler: handle(Effect.gen(function*() {
      claims.claim(event)
      const attempt = Option.getOrElse(resumed, (): Attempt => ({ request, kind, fiber: runner.start(request), drawing: drawingOf(event) }))
      MutableRef.set(drawing, attempt.drawing)
      const own = attempts.owning(attempt, event.signal)
      MutableRef.set(owner, Option.some(own))
      // The attempt's own end stops the waiting. This handler's interruption does
      // not: that is the abort above, which leaves a turn for the next event.
      const exit = yield* Fiber.await(attempt.fiber)
      const refused = <E>(why: Effect.Effect<never, E>) => Effect.andThen(Effect.sync(own.detach), why)
      const commit = yield* Exit.match(exit, {
        onFailure: (cause) => refused(Effect.failCause(cause)),
        onSuccess: (decision) => Match.value(decision).pipe(
          Match.tag("Cancel", () => refused(Effect.fail(new NavigationCancelled()))),
          // The navigation held is cancelled, and the one to where it leads made anew.
          Match.tag("Redirect", ({ again }) => Effect.andThen(Effect.sync(() => void runner.fork(again)), refused(Effect.fail(new NavigationCancelled())))),
          Match.tag("Commit", (commit) => Effect.succeed(commit)),
          Match.exhaustive,
        ),
      })
      MutableRef.set(decided, Option.some(commit))
      keepPosition()
    }), event.signal),
    handler: () => {
      for (const own of Option.toArray(MutableRef.get(owner))) own.detach()
      return commitHandler(MutableRef.get(decided), event, MutableRef.get(drawing))()
    },
  })
}
})

/** The native deferred commit: the browser holds the URL while the router decides. */
export class NativeCommits extends Context.Service<NativeCommits, { readonly hold: Effect.Success<ReturnType<typeof make>> }>()("effect-router/navigation/browser/NativeCommits") {}

export const layer = Layer.effect(NativeCommits, Effect.map(make(), (hold) => ({ hold })))
