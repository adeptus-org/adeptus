import { Boolean as Bool, Context, Effect, Fiber, Layer, Match, MutableRef, Option } from "effect"
import type { Held } from "./Attempts"
import { drawingOf } from "../DrawingNavigation"
import type { Drawing } from "../DrawingNavigation"
import { quiet, wrapInfo } from "./Envelope"
import type { InfoEnvelope } from "./Envelope"
import { abandoned } from "../../core/Navigation"
import type { Commit, NavigationRequest } from "../../core/Navigation"
import { leadsHere, requestTo } from "./Leads"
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

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { navigation, window, claims, handler } = yield* ListenerInputs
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

  const replayed = ({ event, request, kind }: Held): void => {
    claims.claim(event)
    event.preventDefault()
    const drawing = drawingOf(event)
    /** Makes the navigation again, to the address that was decided, marked to commit it at once. */
    const again = (decided: Commit, to: NavigationRequest) => {
      const href = to.url.href
      const commit = `${href}#${MutableRef.incrementAndGet(commitCount)}`
      commits.set(commit, { decided, href, drawing })
      keepPosition()
      const result = navigation.navigate(href, {
        history: kind,
        state: to.entryState,
        info: wrapInfo({ ...to.info, key: Option.getOrNull(to.key) }, commit),
      })
      result.committed?.catch(() => {
        commits.delete(commit)
        runner.fork(abandoned(decided))
      })
      quiet(result)
    }
    /** Decides a request, and what it leads to. The event was cancelled and the URL has
     * not moved: a redirect of this document is decided where the one before ended,
     * with no navigation of the browser's between them. */
    const decideThrough = (asked: NavigationRequest): void => {
      const fiber = runner.start(asked)
      // No navigation of the browser's is under way for its stop button to stop:
      // Escape stops this one while it is decided, the URL left where it was.
      const stop = (event: Event) => {
        if (Reflect.get(event, "key") === "Escape" && !event.defaultPrevented) runner.fork(Fiber.interrupt(fiber))
      }
      window.addEventListener("keydown", stop)
      fiber.addObserver(() => window.removeEventListener("keydown", stop))
      runner.fork(
        Effect.map(Fiber.join(fiber), (decided) =>
          Match.value(decided).pipe(
            Match.tag("Commit", (commit) => again(commit, asked)),
            Match.tag("Cancel", () => undefined),
            Match.tag("Redirect", (redirect) =>
              Bool.match(leadsHere(handler, asked.url, redirect), {
                onTrue: () => decideThrough(requestTo(asked, redirect)),
                onFalse: () => void runner.fork(redirect.again),
              }),
            ),
            Match.exhaustive,
          ),
        ),
      )
    }
    decideThrough(request)
  }

  /** Lets go of every decision waiting, as the listener stops. */
  const clear = () => commits.clear()

  return { replayed, takeCommit, clear }
})

/** The emulated deferred commit: decided first, then committed by a second navigation. */
export class EmulatedCommits
  extends /*#__PURE__*/ Context.Service<EmulatedCommits, Effect.Success<ReturnType<typeof make>>>()(
    "adeptus/navigation/browser/EmulatedCommits",
  ) {}

export const layer = /*#__PURE__*/ Layer.effect(EmulatedCommits, make())
