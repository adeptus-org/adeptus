import { Boolean as Bool, Context, Effect, Exit, Fiber, Layer, Match, MutableRef, Option, Result } from "effect"
import type { Attempt, Held, Waiting } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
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
  return (held: Held): void => {
    const { event, kind } = held
    // What the event's handlers work with, each taken once and let go of as soon as its
    // handling ends: drawn, refused or aborted. The browser may keep a navigate event and
    // its handlers long after the navigation (Chromium does, for one cancelled or
    // interrupted), and they must not keep the request, the element that started it, the
    // decision or the screen it draws. So no handler below reads `held`: only these refs,
    // which are emptied.
    const asked = MutableRef.make(Option.some({ request: held.request, resumed: held.resumed }))
    const decided = MutableRef.make(Option.none<Commit>())
    const owner = MutableRef.make(Option.none<Waiting>())
    const drawing = MutableRef.make(Option.none<Drawing>())
    const release = () => {
      MutableRef.set(asked, Option.none())
      MutableRef.set(decided, Option.none())
      MutableRef.set(owner, Option.none())
      MutableRef.set(drawing, Option.none())
    }
    event.signal.addEventListener("abort", release, { once: true })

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
                      const next = requestTo(attempt.request, redirect)
                      return decidedThrough(controller, {
                        request: next,
                        kind: attempt.kind,
                        fiber: runner.start(next),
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
            const taken = MutableRef.getAndSet(asked, Option.none())
            if (Option.isNone(taken)) return yield* new NavigationCancelled()
            const { request, resumed } = taken.value
            const attempt = Option.getOrElse(resumed, (): Attempt => ({
              request,
              kind,
              fiber: runner.start(request),
              drawing: drawingOf(event),
            }))
            MutableRef.set(drawing, Option.some(attempt.drawing))
            MutableRef.set(decided, Option.some(yield* decidedThrough(controller, attempt)))
            keepPosition()
          }).pipe(Effect.onError(() => Effect.sync(release))),
          event.signal,
        )(),
      handler: () => {
        const own = MutableRef.get(owner)
        if (Option.isSome(own)) own.value.detach()
        const commit = MutableRef.get(decided)
        const drawn = Option.getOrElse(MutableRef.get(drawing), () => drawingOf(event))
        release()
        return commitHandler(commit, event, drawn)()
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
