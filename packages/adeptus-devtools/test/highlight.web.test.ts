// @vitest-environment happy-dom
import { Effect, Stream, SubscriptionRef } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import * as Highlight from "../src/Highlight"
import type { PickedAncestor } from "../src/ChannelProtocol"

const row: PickedAncestor = {
  id: "c1",
  label: "Row",
  kind: "component",
  ownsScreen: false,
  regions: [],
  component: {
    handleId: "c1",
    props: {},
    hasPropOverride: false,
    follows: {},
    uses: [],
    identity: { kind: "key", value: "quito", local: true },
  },
}

const host = () => document.querySelector<HTMLElement>("[data-adeptus-highlight]")
const part = (name: string) => host()?.shadowRoot?.querySelector<HTMLElement>(name)
const elementAt = (rect: DOMRect) => {
  const button = document.createElement("button")
  button.getBoundingClientRect = () => rect
  document.body.append(button)
  return button
}
const noDrawer: Highlight.DrawerInset = { current: () => 0, changes: Stream.empty }
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { interval: 10 }))

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it("marks the live handle in a non-interactive shadow and releases it on clear or scope exit", async () => {
  const report = vi.fn()
  const button = elementAt(new DOMRect(32, 120, 127.9, 40))
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const overlay = yield* Highlight.make(document, report, noDrawer)
        expect(host()).toBeNull()
        overlay.show(row, true, () => button)
        expect(host()?.style.pointerEvents).toBe("none")
        expect(host()?.getAttribute("aria-hidden")).toBe("true")
        expect(host()?.dataset.preview).toBe("true")
        expect(part(".tip")?.textContent).toContain('key "quito"')
        expect(part(".tip")?.textContent).toContain("128 × 40")
        expect(part(".box")?.style.left).toBe("32px")
        expect(report).toHaveBeenCalledExactlyOnceWith("c1", "visible")
        const { component: _, ...unnamed } = row
        overlay.show({ ...unnamed, id: "c2", label: "<img>" }, false, () => button)
        expect(host()?.dataset.preview).toBe("false")
        expect(part(".tip")?.textContent).toContain("<img>")
        expect(part(".tip img")).toBeNull()
        expect(report).toHaveBeenLastCalledWith("c2", "visible")
        overlay.clear()
        expect(host()).toBeNull()
        overlay.show(row, false, () => button)
        window.dispatchEvent(new Event("resize"))
      }),
    ),
  )
  expect(host()).toBeNull()
  expect(report).toHaveBeenCalledTimes(3)
})

it("tracks scrolling and layout changes, reporting only visibility changes and scrolling only on request", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const report = vi.fn()
        const overlay = yield* Highlight.make(document, report, noDrawer)
        const rect = new DOMRect(32, window.innerHeight + 40, 120, 40)
        const button = elementAt(rect)
        const scroll = vi.spyOn(button, "scrollIntoView")
        overlay.show(row, false, () => button)
        expect(report).toHaveBeenCalledExactlyOnceWith("c1", "below")
        expect(part(".box")?.hidden).toBe(true)
        expect(scroll).not.toHaveBeenCalled()
        overlay.scrollIntoView()
        expect(scroll).toHaveBeenCalledOnce()
        rect.y = 115
        document.dispatchEvent(new Event("scroll"))
        yield* until(() => expect(part(".box")?.style.top).toBe("115px"))
        expect(report).toHaveBeenLastCalledWith("c1", "visible")
        rect.y = 125
        window.dispatchEvent(new Event("resize"))
        yield* until(() => expect(part(".box")?.style.top).toBe("125px"))
        expect(report).toHaveBeenCalledTimes(2)
        rect.y = -55
        button.className = "moved"
        yield* until(() => expect(report).toHaveBeenLastCalledWith("c1", "above"))
        rect.x = -200
        rect.y = 50
        window.dispatchEvent(new Event("resize"))
        yield* until(() => expect(report).toHaveBeenLastCalledWith("c1", "outside"))
      }),
    ),
  ))

it("resolves a replaced root, loses disconnected nodes and stops watching on clear", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const report = vi.fn()
        const overlay = yield* Highlight.make(document, report, noDrawer)
        let button = elementAt(new DOMRect(0, 20, 30, 50))
        const resolve = vi.fn(() => button)
        overlay.show(row, false, resolve)
        button.remove()
        button = elementAt(new DOMRect(0, 110, 50, 50))
        yield* until(() => expect(part(".box")?.style.top).toBe("110px"))
        expect(report).toHaveBeenCalledOnce()
        button.remove()
        yield* until(() => expect(report).toHaveBeenLastCalledWith("c1", "unavailable"))
        expect(part(".tip")?.hidden).toBe(true)
        window.dispatchEvent(new Event("resize"))
        overlay.clear()
        resolve.mockClear()
        document.body.append(button)
        window.dispatchEvent(new Event("scroll"))
        yield* Effect.promise(() => new Promise<void>((done) => window.requestAnimationFrame(() => done())))
        expect(resolve).not.toHaveBeenCalled()
      }),
    ),
  ))

it("clips to a nested scrollport and reports every explicit request, including a new inspector", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const report = vi.fn()
        const overlay = yield* Highlight.make(document, report, noDrawer)
        const parent = document.createElement("div")
        parent.style.overflowY = "auto"
        parent.getBoundingClientRect = () => new DOMRect(0, 100, 300, 100)
        const rect = new DOMRect(0, 220, 120, 40)
        const button = elementAt(rect)
        parent.append(button)
        document.body.append(parent)
        overlay.show(row, true, () => button)
        overlay.show(row, true, () => button)
        expect(report.mock.calls).toEqual([
          ["c1", "below"],
          ["c1", "below"],
        ])
        overlay.show(row, false, () => button)
        expect(report).toHaveBeenCalledTimes(3)
        rect.y = 175
        parent.dispatchEvent(new Event("scroll"))
        yield* until(() => expect(part(".box")?.style.height).toBe("25px"))
        expect(part(".tip")?.textContent).toContain("120 × 40")
        expect(report).toHaveBeenLastCalledWith("c1", "visible")
      }),
    ),
  ))

it("keeps the mark, tooltip and requested scroll center above the open, resizable drawer", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const inset = yield* SubscriptionRef.make(0)
        const drawer: Highlight.DrawerInset = {
          current: () => SubscriptionRef.getUnsafe(inset),
          changes: SubscriptionRef.changes(inset),
        }
        const rect = new DOMRect(32, 335, 110, 40)
        const button = elementAt(rect)
        const report = vi.fn()
        const overlay = yield* Highlight.make(document, report, drawer)
        overlay.show(row, false, () => button)
        expect(report).toHaveBeenLastCalledWith("c1", "visible")
        // The panel opens its drawer: nothing about it is read from the page.
        yield* SubscriptionRef.set(inset, window.innerHeight - 256)
        yield* until(() => expect(report).toHaveBeenLastCalledWith("c1", "below"))
        const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
        overlay.scrollIntoView()
        expect(scroll).toHaveBeenCalledWith({ top: 355 - 128, behavior: "instant" })
        rect.y = 108
        window.dispatchEvent(new Event("scroll"))
        yield* until(() => expect(part(".box")?.style.top).toBe("108px"))
        yield* SubscriptionRef.set(inset, window.innerHeight - 130)
        yield* until(() => expect(part(".box")?.style.height).toBe("22px"))
        rect.y = 15
        rect.height = 350
        window.dispatchEvent(new Event("resize"))
        yield* until(() => expect(part(".tip")?.style.top).toBe("88px"))
        yield* SubscriptionRef.set(inset, 0)
        yield* until(() => expect(part(".box")?.style.height).toBe("350px"))
      }),
    ),
  ))
