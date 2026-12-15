// @vitest-environment happy-dom
// A container with a scroll of its own, marked `data-router-scroll="name"`, is kept and
// put back as the window's is: where it was left, for Back and Forward; at its top, for
// another page.
import { Effect } from "effect"
import { expect, it } from "vitest"
import { positionsFor } from "../../src/navigation/browser/Scroll"

/** As much of the browser's history as the scroll positions read. */
const history = () => {
  const entry = (key: string) => ({ key, addEventListener: () => undefined, removeEventListener: () => undefined })
  const entries = [entry("k0"), entry("k1")]
  const at = { index: 0 }
  const navigation = {
    get currentEntry() {
      return entries[at.index]
    },
    entries: () => entries,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
  return {
    navigation: navigation as unknown as typeof globalThis.navigation,
    go: (index: number) => {
      at.index = index
    },
  }
}

/** A navigation's event as it is drawn: where it arrives, and how. */
const arriving = (key: string, navigationType: NavigationType) => {
  const scrolledByBrowser = { times: 0 }
  const event = {
    destination: { key },
    navigationType,
    scroll: () => {
      scrolledByBrowser.times++
    },
  }
  return { event: event as unknown as NavigateEvent, scrolledByBrowser }
}

const panel = (name: string) => {
  const element = document.createElement("div")
  element.setAttribute("data-router-scroll", name)
  // happy-dom lays nothing out: a container scrolls to where it is told.
  element.scrollTo = (options?: ScrollToOptions | number) => {
    for (const to of typeof options === "object" ? [options] : []) {
      element.scrollTop = to.top ?? 0
      element.scrollLeft = to.left ?? 0
    }
  }
  document.body.append(element)
  return element
}

it("Back puts each marked container where its entry left it, and another page starts each at its top", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        document.body.replaceChildren()
        const sheet = panel("sheet")
        const list = panel("list")
        const { navigation, go } = history()
        const { keepPosition, scrolled } = yield* positionsFor(navigation, window)
        // The reader scrolled both at the first entry, then follows a link.
        sheet.scrollTop = 240
        list.scrollTop = 90
        keepPosition()
        go(1)
        const pushed = arriving("k1", "push")
        yield* scrolled(pushed.event)
        // Another page: the window is the browser's to scroll, the containers start over.
        expect(pushed.scrolledByBrowser.times).toBe(1)
        expect([sheet.scrollTop, list.scrollTop]).toEqual([0, 0])
        // Scrolled again there, then Back.
        sheet.scrollTop = 30
        keepPosition()
        go(0)
        const back = arriving("k0", "traverse")
        yield* scrolled(back.event)
        expect(back.scrolledByBrowser.times).toBe(0)
        expect([sheet.scrollTop, list.scrollTop]).toEqual([240, 90])
        // Forward: the second entry's own.
        go(1)
        yield* scrolled(arriving("k1", "traverse").event)
        expect([sheet.scrollTop, list.scrollTop]).toEqual([30, 0])
      }),
    ),
  ))

it("a container that was not there when its entry was left starts at its top", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        document.body.replaceChildren()
        const { navigation, go } = history()
        const { keepPosition, scrolled } = yield* positionsFor(navigation, window)
        keepPosition()
        go(1)
        keepPosition()
        go(0)
        const late = panel("late")
        late.scrollTop = 55
        yield* scrolled(arriving("k0", "traverse").event)
        expect(late.scrollTop).toBe(0)
      }),
    ),
  ))
