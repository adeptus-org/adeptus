import { Boolean as Bool, Context, Effect, Exit, Fiber, Layer, Match, MutableRef, Option, Result } from "effect"
import type { Attempt, Held, Waiting } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import { NavigationCancelled } from "../../core/Navigation"
import type { Commit, NavigationRequest, Redirect } from "../../core/Navigation"
import { leadsHere, requestTo } from "./Leads"
import { HistoryRunner, ListenerInputs } from "./Inputs"
import { HeldAttempts } from "./Attempts"
import { ScrollPositions } from "./Scroll"
import { CommitDrawing } from "./CommitDrawing"

// The native deferred commit: the browser holds the URL while the precommit handler
// decides, and its handler draws what was decided.

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { claims, handler } = yield* ListenerInputs
  const { runner, handle } = yield* HistoryRunner
  const attempts = yield* HeldAttempts
  const { keepPosition } = yield* ScrollPositions
  const { commitHandler } = yield* CommitDrawing
  return ({ event, request, kind, resumed }: Held): void => {
    const decided = MutableRef.make(Option.none<Commit>())
    const owner = MutableRef.make(Option.none<Waiting>())
    const drawing = MutableRef.make(drawingOf(event))

    /** Takes the navigation held on to where a redirect leads, if the browser lets it:
     * the precommit controller's own `redirect`, which another origin, or a browser
     * without it, refuses. */
    const carriedOn = (
      controller: NavigationPrecommitController,
      asked: NavigationRequest,
      redirect: Redirect,
    ): boolean =>
      leadsHere(handler, asked.url, redirect) &&
      Result.isSuccess(Result.try(() => controller.redirect(redirect.to.href)))

    /** Waits for an attempt's decision, and for those it leads to: a redirect goes on
     * inside this same navigation, decided to its target with the URL still held. One
     * the browser cannot take there is made anew, and this navigation cancelled. */
    const decidedThrough = (
      controller: NavigationPrecommitController,
      attempt: Attempt,
    ): Effect.Effect<Commit, NavigationCancelled> =>
      Effect.gen(function* () {
        const own = attempts.owning(attempt, event.signal)
        MutableRef.set(owner, Option.some(own))
        // The attempt's own end stops the waiting. This handler's interruption does
        // not: that is the abort above, which leaves a turn for the next event.
        const exit = yield* Fiber.await(attempt.fiber)
        const refused = <E>(why: Effect.Effect<never, E>) => Effect.andThen(Effect.sync(own.detach), why)
        const cancelled = refused(Effect.fail(new NavigationCancelled()))
        return yield* Exit.match(exit, {
          onFailure: (cause) => refused(Effect.failCause(cause)),
          onSuccess: (decision) =>
            Match.value(decision).pipe(
              Match.tag("Cancel", () => cancelled),
              Match.tag("Commit", (commit) => Effect.succeed(commit)),
              Match.tag("Redirect", (redirect) =>
                Bool.match(carriedOn(controller, attempt.request, redirect), {
                  onTrue: () =>
                    Effect.suspend(() => {
                      own.detach()
                      const asked = requestTo(attempt.request, redirect)
                      return decidedThrough(controller, {
                        request: asked,
                        kind: attempt.kind,
                        fiber: runner.start(asked),
                        drawing: attempt.drawing,
                      })
                    }),
                  onFalse: () =>
                    Effect.andThen(
                      Effect.sync(() => void runner.fork(redirect.again)),
                      cancelled,
                    ),
                }),
              ),
              Match.exhaustive,
            ),
        })
      })

    event.intercept({
      focusReset: "manual",
      scroll: "manual",
      precommitHandler: (controller) =>
        handle(
          Effect.gen(function* () {
            claims.claim(event)
            const attempt = Option.getOrElse(resumed, (): Attempt => ({
              request,
              kind,
              fiber: runner.start(request),
              drawing: drawingOf(event),
            }))
            MutableRef.set(drawing, attempt.drawing)
            MutableRef.set(decided, Option.some(yield* decidedThrough(controller, attempt)))
            keepPosition()
          }),
          event.signal,
        )(),
      handler: () => {
        const own = MutableRef.get(owner)
        if (Option.isSome(own)) own.value.detach()
        return commitHandler(MutableRef.get(decided), event, MutableRef.get(drawing))()
      },
    })
  }
})

/** The native deferred commit: the browser holds the URL while the router decides. */
export class NativeCommits
  extends /*#__PURE__*/ Context.Service<NativeCommits, { readonly hold: Effect.Success<ReturnType<typeof make>> }>()(
    "adeptus/navigation/browser/NativeCommits",
  ) {}

export const layer = /*#__PURE__*/ Layer.effect(
  NativeCommits,
  /*#__PURE__*/ Effect.map(make(), (hold) => ({ hold })),
)
