import { Context, Effect, Fiber, Layer, Match, MutableRef, Option } from "effect"
import type { Held } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
import { quiet, wrapInfo } from "./Envelope"
import type { InfoEnvelope } from "./Envelope"
import { abandoned } from "../Navigation"
import type { Commit } from "../Navigation"
import { HistoryRunner, ListenerInputs } from "./Inputs"
import { ScrollPositions } from "./Scroll"

// The emulated deferred commit (and a form posted to its own page, in both modes): the
// URL stays where it is while the data loads, then the navigation is made again, as
// the kind it should be, marked to commit what was decided at once.

/** A decision waiting for its second navigation, with the address it is for. */
export interface Waiting {
  readonly decided: Commit
  readonly href: string
  readonly drawing: Drawing
}

export const make = Effect.fnUntraced(function*() {
  const { navigation, claims } = yield* ListenerInputs
  const { runner } = yield* HistoryRunner
  const { keepPosition } = yield* ScrollPositions
  // A marker that names none of the decisions waiting (used already, or copied by
  // other code) is no commit, and the navigation is taken as any other.
  const commitCount = MutableRef.make(0)
  const commits = new Map<string, Waiting>()

  /** The decision an event's marker names, if one waits for it: taken. */
  const takeCommit = (envelope: InfoEnvelope): Option.Option<Waiting> =>
    Option.flatMap(Option.fromUndefinedOr(envelope.commit), (marker) => {
      const waiting = Option.fromNullishOr(commits.get(marker))
      commits.delete(marker)
      return waiting
    })

  const replayed = ({ event, url, request, kind, info }: Held): void => {
    claims.claim(event)
    event.preventDefault()
    const fiber = runner.start(request)
    const again = (decided: Commit) => {
      const commit = `${url.href}#${MutableRef.incrementAndGet(commitCount)}`
      commits.set(commit, { decided, href: url.href, drawing: drawingOf(event) })
      keepPosition()
      const result = navigation.navigate(url.href, {
        history: kind,
        state: event.destination.getState(),
        info: wrapInfo({ ...info, key: Option.getOrNull(request.key) }, commit),
      })
      result.committed?.catch(() => {
        commits.delete(commit)
        runner.fork(abandoned(decided))
      })
      quiet(result)
    }
    runner.fork(Effect.map(Fiber.join(fiber), (decided) =>
      Match.value(decided).pipe(
        Match.tag("Commit", again),
        Match.tag("Cancel", () => undefined),
        // The event was cancelled already: the navigation to where it leads, anew.
        Match.tag("Redirect", ({ again }) => void runner.fork(again)),
        Match.exhaustive,
      )))
  }

  /** Lets go of every decision waiting, as the listener stops. */
  const clear = () => commits.clear()

  return { replayed, takeCommit, clear }
})

/** The emulated deferred commit: decided first, then committed by a second navigation. */
export class EmulatedCommits extends Context.Service<EmulatedCommits, Effect.Success<ReturnType<typeof make>>>()("effect-router/navigation/browser/EmulatedCommits") {}

export const layer = Layer.effect(EmulatedCommits, make())
