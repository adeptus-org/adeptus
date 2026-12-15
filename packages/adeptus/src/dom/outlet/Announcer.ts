import { Duration, Effect, FiberHandle, MutableRef, Option } from "effect"
import type { Scope } from "effect"
import type { NavigationId, ScreenId } from "../../core/Ids"
import type { AnyRoute } from "../../core/route/Route"
import type { RouterState } from "../../core/router/screen/State"

/**
 * What the outlet tells assistive technology of navigations, in live regions of its
 * own: the title of each screen a navigation draws (politely), a navigation still
 * pending after `pendingAfter` (politely), and one that failed where it started, the
 * screen left as it was (as an alert, and as a warning in the app's log). The first
 * screen of the document is the browser's to announce.
 */
export interface Announcer<Rt extends AnyRoute> {
  readonly follow: (state: RouterState<Rt>) => void
  /** Takes the live regions away: the outlet is unmounted. */
  readonly clear: () => void
}

/** Read by assistive technology, and drawn nowhere. */
const hidden =
  "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0"

export const make = <Rt extends AnyRoute>(
  document: Document,
  outlet: HTMLElement,
  options: {
    readonly pendingAfter: Duration.Duration
    readonly run: (effect: Effect.Effect<unknown>) => unknown
    readonly warn: (message: string) => void
  },
): Effect.Effect<Announcer<Rt>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const region = (attributes: Readonly<Record<string, string>>) => {
      const element = document.createElement("div")
      element.setAttribute("style", hidden)
      element.setAttribute("data-router-announcer", "")
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
      return element
    }
    const polite = region({ "aria-live": "polite", "aria-atomic": "true" })
    const alert = region({ role: "alert", "aria-atomic": "true" })
    const say = (into: HTMLElement, text: string) => {
      if (!into.isConnected) document.body.append(into)
      into.textContent = text
    }

    const timer = yield* FiberHandle.make<void, never>()
    const later = yield* FiberHandle.runtime(timer)<never>()
    const lastScreen = MutableRef.make(Option.none<ScreenId>())
    const lastPending = MutableRef.make(Option.none<NavigationId>())
    const lastFailed = MutableRef.make(Option.none<NavigationId>())

    /** What names the screen drawn: the document's title, set as it was drawn, else its
     * first heading, else its address. */
    const titleOf = (state: RouterState<Rt>) =>
      [document.title, outlet.querySelector("h1")?.textContent ?? "", state.screen.href]
        .map((text) => text.trim())
        .find((text) => text !== "") ?? state.screen.href

    const follow = (state: RouterState<Rt>) => {
      const { screen, origin } = state
      // A loading screen is told as pending; the first screen with content is the
      // document's own, which the browser announces.
      if (screen._tag !== "Loading") {
        const previous = MutableRef.getAndSet(lastScreen, Option.some(screen.screenId))
        if (Option.isSome(previous) && previous.value !== screen.screenId) {
          options.run(FiberHandle.clear(timer))
          say(polite, titleOf(state))
        }
      }
      if (origin?.phase === "pending" && !Option.contains(MutableRef.get(lastPending), origin.id)) {
        MutableRef.set(lastPending, Option.some(origin.id))
        const id = origin.id
        later(
          Effect.andThen(
            Effect.sleep(options.pendingAfter),
            Effect.sync(() => say(polite, `Loading ${origin.href}`)).pipe(
              Effect.when(Effect.sync(() => Option.contains(MutableRef.get(lastPending), id))),
            ),
          ),
        )
      }
      if (origin?.phase !== "pending") MutableRef.set(lastPending, Option.none())
      if (origin?.phase === "failed" && !Option.contains(MutableRef.get(lastFailed), origin.id)) {
        MutableRef.set(lastFailed, Option.some(origin.id))
        options.run(FiberHandle.clear(timer))
        say(alert, `Could not open ${origin.href}`)
        options.warn(
          `Adeptus: the navigation to ${origin.href} failed where it started (${origin.error?._tag ?? "unknown"}); the screen stays as it was.`,
        )
      }
    }

    return {
      follow,
      clear: () => {
        options.run(FiberHandle.clear(timer))
        polite.remove()
        alert.remove()
      },
    }
  })
