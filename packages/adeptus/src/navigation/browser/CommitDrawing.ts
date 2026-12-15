import { Boolean as Bool, Context, Effect, Layer, Option } from "effect"
import { DrawingNavigation } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
import { isCommit } from "../../core/Navigation"
import type { Decision, Redirect } from "../../core/Navigation"
import { HistoryRunner } from "./Inputs"
import { ScrollPositions } from "./Scroll"

// How what was decided is drawn: with the drawing of the event that started it, then
// the scroll put back. Not tied to the event's signal: a screen being drawn is drawn whole.

/** The redirect a decision is, if it is one. */
const redirectOf = (decided: Option.Option<Decision>): ReadonlyArray<Redirect> =>
  Option.toArray(Option.filter(decided, (decision): decision is Redirect => decision._tag === "Redirect"))

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { handle, runner } = yield* HistoryRunner
  const { scrolled } = yield* ScrollPositions
  const drawn = (decided: Option.Option<Decision>, event: NavigateEvent, drawing: Drawing): Effect.Effect<void> =>
    Option.match(Option.filter(decided, isCommit), {
      // Nothing to draw. A redirect of a URL that has moved (Back, a reload): the
      // navigation to where it leads, anew, takes this entry's place.
      onNone: () =>
        Effect.andThen(
          Effect.sync(() => {
            for (const { again } of redirectOf(decided)) runner.fork(again)
          }),
          scrolled(event),
        ),
      onSome: (commit) =>
        Effect.flatMap(
          Effect.provideService(commit.render, DrawingNavigation, Option.some(drawing)),
          // Only a new screen takes the scroll. A superseded render owns neither.
          (outcome) =>
            Bool.match(outcome === "replaced", { onTrue: () => scrolled(event), onFalse: () => Effect.void }),
        ),
    })
  /** The handler an event draws what was decided with. */
  const commitHandler = (decided: Option.Option<Decision>, event: NavigateEvent, drawing: Drawing) =>
    handle(drawn(decided, event, drawing))
  return { drawn, commitHandler }
})

export class CommitDrawing
  extends /*#__PURE__*/ Context.Service<CommitDrawing, Effect.Success<ReturnType<typeof make>>>()(
    "adeptus/navigation/browser/CommitDrawing",
  ) {}

export const layer = /*#__PURE__*/ Layer.effect(CommitDrawing, make())
