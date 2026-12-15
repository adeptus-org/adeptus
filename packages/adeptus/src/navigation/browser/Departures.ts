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
 * navigation for a later task), or after a second: a navigation the browser did not go
 * on with tells neither.
 */
export interface Departures {
  /** The page starts a navigation now, which its navigate event will tell. */
  readonly start: () => void
  /** The navigate event the last one started is here. */
  readonly settle: () => void
  /** Whether a navigation the page started is on its way: told once, by the
   * `beforeunload` it fires before its navigate event. */
  readonly taken: () => boolean
}

/** How long a navigation the page started may take to tell its first event. */
const FORGOTTEN_AFTER = "1 second"

/** Each start is forgotten on the app's clock, by a fiber of the scope it is made in.
 * Only the latest start has one: a start replaces the fiber of the one before, so an
 * earlier start's second never forgets a later start. */
export const make: Effect.Effect<Departures, never, Scope.Scope> = /*#__PURE__*/ Effect.gen(function* () {
  const starting = MutableRef.make(false)
  const later = yield* detached(FiberHandle.makeRuntime<never>())
  return {
    start: () => {
      MutableRef.set(starting, true)
      // A navigation the browser did not go on with (a link a handler cancelled after
      // this) tells no event: forgotten all the same. Running it interrupts the
      // previous start's fiber.
      later(
        Effect.delay(
          Effect.sync(() => MutableRef.set(starting, false)),
          FORGOTTEN_AFTER,
        ),
      )
    },
    settle: () => MutableRef.set(starting, false),
    taken: () => MutableRef.getAndSet(starting, false),
  }
})
