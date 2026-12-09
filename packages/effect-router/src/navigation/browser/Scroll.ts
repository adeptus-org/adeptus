import { Context, Effect, Layer, Option, Schema } from "effect"
import { ListenerInputs } from "./Inputs"

/** The scroll position of an entry. */
const Position = Schema.Struct({ left: Schema.Number, top: Schema.Number })
type Position = typeof Position.Type

/** Positions and dispose listeners belong to one active browser history listener. */
export const positionsFor = Effect.fnUntraced(function*(navigation: typeof globalThis.navigation, window: Window) {
  // Where each entry was left, by its key. Chromium's own restoration, called with
  // `event.scroll()` once the screen is drawn, put a list back where the page
  // left behind it had been scrolled, not where the list was left; this is the
  // same position, kept by the router and put back after the data is drawn.
  const positions = new Map<string, Position>()
  const keepPosition = () => {
    for (const entry of Option.toArray(Option.fromNullishOr(navigation.currentEntry))) {
      positions.set(entry.key, { left: window.scrollX, top: window.scrollY })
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
   * Forward, or the browser's own. */
  const scrolled = (event: NavigateEvent) => Effect.sync(() => {
    const kept = Option.filter(Option.fromNullishOr(positions.get(event.destination.key)), () => event.navigationType === "traverse")
    Option.match(kept, {
      onNone: () => event.scroll(),
      onSome: ({ left, top }) => window.scrollTo({ left, top, behavior: "instant" }),
    })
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
    () => Effect.sync(() => {
      navigation.removeEventListener("currententrychange", watchEntries)
      for (const [entry, forget] of watched) entry.removeEventListener("dispose", forget)
      watched.clear()
      positions.clear()
    }),
  )
  return { keepPosition, scrolled }
})

/** Where each entry was left, and what puts it back once its screen is drawn. */
export class ScrollPositions extends Context.Service<ScrollPositions, Effect.Success<ReturnType<typeof positionsFor>>>()("effect-router/navigation/browser/ScrollPositions") {}

export const layer = Layer.effect(ScrollPositions, Effect.flatMap(ListenerInputs, ({ navigation, window }) => positionsFor(navigation, window)))
