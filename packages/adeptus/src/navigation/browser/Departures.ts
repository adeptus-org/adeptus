import { Array as Arr, Effect, FiberHandle, MutableRef, Option } from "effect"
import type { Scope } from "effect"
import { detached } from "../../core/effect/services"
import { isElement } from "../../renderer/Nodes"

/** The address a press of a link takes this document to: none for a press another
 * handler cancelled, one of another button or with a modifier (a new tab or window), a
 * link to another browsing context, or a download. */
export const pressedLink = (event: MouseEvent, document: Document): Option.Option<URL> => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return Option.none()
  const link = Arr.findFirst(
    event.composedPath(),
    (node): node is Element =>
      isElement(node) && (node.localName === "a" || node.localName === "area") && node.hasAttribute("href"),
  )
  return link.pipe(
    Option.filter(
      (element) => ["", "_self"].includes(element.getAttribute("target") ?? "") && !element.hasAttribute("download"),
    ),
    Option.flatMap((element) =>
      Option.liftThrowable(() => new URL(element.getAttribute("href") ?? "", document.baseURI))(),
    ),
  )
}

/**
 * The navigations the page itself is starting (a pressed link, a submitted form, the
 * router's own), told apart from the reader leaving the document. A browser may ask
 * `beforeunload` before its `navigate` event (WebKit does, for a link): the blockers
 * are asked about such a navigation by that event, with where it goes, and not, before
 * it, as an `Unload` that would put the browser's own prompt in front of the reader.
 * One is forgotten at the first of the two that tells it (WebKit schedules a link's
 * navigation for a later task), or a second after it: a navigation the browser did not
 * go on with tells neither.
 */
export interface Departures {
  /** The page starts a navigation now, which its navigate event will tell, unless
   * `cancelled` says, when asked, that a listener after this one cancelled it. */
  readonly start: (cancelled?: () => boolean) => void
  /** The navigate event the last one started is here. */
  readonly settle: () => void
  /** Whether this `beforeunload` is a navigation the page started, and not the reader
   * leaving. The first to ask about an event takes the start; every other listener
   * asking about the same event gets the same answer. */
  readonly taken: (event: Event) => boolean
}

/** How long a navigation the page started may take to tell its first event. */
const FORGOTTEN_AFTER = "1 second"

const never = () => false

/** Each start is forgotten on the app's clock, by a fiber of the scope it is made in.
 * Only the latest start has one: a start replaces the fiber of the one before, so an
 * earlier start's second never forgets a later start. */
export const make: Effect.Effect<Departures, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  // The start on its way, with how to tell it was cancelled after it.
  const starting = MutableRef.make<Option.Option<() => boolean>>(Option.none())
  // The last beforeunload asked about, and what it was told.
  const answered = MutableRef.make<Option.Option<{ readonly event: Event; readonly taken: boolean }>>(Option.none())
  const later = yield* detached(FiberHandle.makeRuntime<never>())
  return {
    start: (cancelled = never) => {
      MutableRef.set(starting, Option.some(cancelled))
      // A navigation the browser did not go on with (a link a handler cancelled after
      // this) tells no event: forgotten all the same. Running it interrupts the
      // previous start's fiber.
      later(
        Effect.delay(
          Effect.sync(() => MutableRef.set(starting, Option.none())),
          FORGOTTEN_AFTER,
        ),
      )
    },
    settle: () => MutableRef.set(starting, Option.none()),
    taken: (event) => {
      const before = MutableRef.get(answered)
      if (Option.isSome(before) && before.value.event === event) return before.value.taken
      // A start a later listener cancelled is no navigation: the reader is leaving.
      const taken = Option.exists(MutableRef.getAndSet(starting, Option.none()), (cancelled) => !cancelled())
      MutableRef.set(answered, Option.some({ event, taken }))
      return taken
    },
  }
})
