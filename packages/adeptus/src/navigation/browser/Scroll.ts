import { Context, Effect, Layer, Option, Schema, Predicate } from "effect"
import { ListenerInputs } from "./Inputs"

/** A scroll position: the window's, or a container's. */
const Position = /*#__PURE__*/ Schema.Struct({ left: Schema.Number, top: Schema.Number })
type Position = typeof Position.Type

/** Where an entry was left: its window, and each container with a scroll of its own
 * that the page marks `data-router-scroll="name"`, by that name. */
interface Left {
  readonly window: Position
  readonly containers: ReadonlyMap<string, Position>
}

const top: Position = { left: 0, top: 0 }

/** The containers a page marks as scrolling on their own, each by its name: a list in
 * a panel, a sheet over the page. The router keeps and puts back their scroll as it
 * does the window's. */
const containersIn = (document: Document): ReadonlyArray<readonly [string, Element]> =>
  Array.from(
    document.querySelectorAll("[data-router-scroll]"),
    (element) => [element.getAttribute("data-router-scroll") ?? "", element] as const,
  )

/** Positions and dispose listeners belong to one active browser history listener. */
export const positionsFor = /*#__PURE__*/ Effect.fnUntraced(function* (
  navigation: typeof globalThis.navigation,
  window: Window,
) {
  // Where each entry was left, by its key. Chromium's own restoration, called with
  // `event.scroll()` once the screen is drawn, put a list back where the page
  // left behind it had been scrolled, not where the list was left; this is the
  // same position, kept by the router and put back after the data is drawn.
  const positions = new Map<string, Left>()
  const keepPosition = () => {
    const entry = navigation.currentEntry
    if (Predicate.isNotNullish(entry)) {
      positions.set(entry.key, {
        window: { left: window.scrollX, top: window.scrollY },
        containers: new Map(
          containersIn(window.document).map(([name, element]) => [
            name,
            { left: element.scrollLeft, top: element.scrollTop },
          ]),
        ),
      })
    }
  }
  /** Puts each marked container where `at` says: at its top, when it says nothing of it. */
  const scrollContainers = (at: ReadonlyMap<string, Position>) => {
    for (const [name, element] of containersIn(window.document)) {
      element.scrollTo({ ...Option.getOrElse(Option.fromNullishOr(at.get(name)), () => top), behavior: "instant" })
    }
  }
  // Positions of entries the browser drops go with them: each entry, with what
  // forgets it when it is disposed.
  const watched = new Map<NavigationHistoryEntry, () => void>()
  const watch = (entry: NavigationHistoryEntry) => {
    const forget = () => {
      positions.delete(entry.key)
      watched.delete(entry)
    }
    watched.set(entry, forget)
    entry.addEventListener("dispose", forget, { once: true })
  }

  /** The scroll of the entry arrived at: where the router kept it, for Back and
   * Forward, or the browser's own, with every marked container at its top: another
   * page starts from its beginning. */
  const scrolled = (event: NavigateEvent) =>
    Effect.sync(() => {
      const kept = Option.filter(
        Option.fromNullishOr(positions.get(event.destination.key)),
        () => event.navigationType === "traverse",
      )
      if (Option.isSome(kept)) {
        window.scrollTo({ ...kept.value.window, behavior: "instant" })
        scrollContainers(kept.value.containers)
      } else {
        event.scroll()
        scrollContainers(new Map())
      }
    })
  const watchEntries = () => {
    for (const entry of navigation.entries()) {
      if (!watched.has(entry)) watch(entry)
    }
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      navigation.addEventListener("currententrychange", watchEntries)
      watchEntries()
    }),
    () =>
      Effect.sync(() => {
        navigation.removeEventListener("currententrychange", watchEntries)
        for (const [entry, forget] of watched) entry.removeEventListener("dispose", forget)
        watched.clear()
        positions.clear()
      }),
  )
  return { keepPosition, scrolled }
})

/** Where each entry was left, and what puts it back once its screen is drawn. */
export class ScrollPositions
  extends /*#__PURE__*/ Context.Service<ScrollPositions, Effect.Success<ReturnType<typeof positionsFor>>>()(
    "adeptus/navigation/browser/ScrollPositions",
  ) {}

export const layer = /*#__PURE__*/ Layer.effect(
  ScrollPositions,
  /*#__PURE__*/ Effect.flatMap(ListenerInputs, ({ navigation, window }) => positionsFor(navigation, window)),
)
