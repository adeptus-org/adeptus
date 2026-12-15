// @vitest-environment happy-dom
import { type Journal, NavigationId } from "@adeptus/core"
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import * as Panel from "../src/Panel"
import type { DevtoolsControls } from "../src/Store"
import * as Controls from "../src/Controls"

type Sample = typeof Journal.TransportRecorded.Type

// Órbita's 19 live records, with one commit before both channels close.
const live = (at: number, phase: Sample["phase"], fields: Partial<Sample> = {}): Sample => ({
  _tag: "TransportRecorded",
  seq: 0,
  route: "orbit-shell",
  scopeId: 1,
  channelId: 1,
  transport: "sse",
  at,
  attempt: 1,
  phase,
  ...fields,
})
const socket = (at: number, phase: Sample["phase"], fields: Partial<Sample> = {}) =>
  live(at, phase, { transport: "websocket", channelId: 2, ...fields })
const navigation = NavigationId.make(4)
const orbit: Journal.RouterEvent[] = [
  live(51, "connecting"),
  socket(52, "connecting"),
  live(68, "open", { elapsedMs: 17.8 }),
  socket(79, "open", { elapsedMs: 27 }),
  live(1070, "activity", { messages: 2, replayed: 0, firstSequence: 1797171883, lastSequence: 1797171884 }),
  socket(1081, "activity", { messages: 1 }),
  live(3077, "activity", { messages: 2, replayed: 0, firstSequence: 1797171885, lastSequence: 1797171886 }),
  { _tag: "NavigationStarted", seq: 24, at: 3798, navigation, href: "/operaciones", by: "user", kind: "push" },
  { _tag: "NavigationEnded", seq: 30, at: 3807, navigation, outcome: "committed", screen: "Ready" },
  live(4078, "activity", { messages: 1, replayed: 0, firstSequence: 1797171887, lastSequence: 1797171887 }),
  live(4078, "closed", { elapsedMs: 4010.1 }),
  socket(4142, "closed", { elapsedMs: 4063 }),
  socket(5659, "reconnecting", { attempt: 2 }),
  socket(5662, "open", { attempt: 2, elapsedMs: 3.7 }),
  socket(6665, "activity", { attempt: 2, messages: 1 }),
  live(18157, "reconnecting", { attempt: 2 }),
  live(18167, "open", { attempt: 2, elapsedMs: 10.3 }),
  live(18167, "gap", { attempt: 2, firstSequence: 1797171888, lastSequence: 1797171889, missing: 2 }),
  live(18210, "activity", {
    attempt: 2,
    firstSequence: 1797171890,
    lastSequence: 1797171901,
    messages: 12,
    replayed: 12,
    elapsedMs: 42.5,
  }),
  live(18210, "closed", { attempt: 2, elapsedMs: 42.9 }),
  socket(18277, "closed", { attempt: 2, elapsedMs: 12615 }),
]

const withPanel = (
  mode: "docked" | "popout",
  test: (root: ShadowRoot, panel: Panel.Panel, controls: DevtoolsControls) => Promise<void>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const controls = { ...Controls.inert, command: vi.fn() }
        const panel = yield* Panel.mount(document, controls, { open: true, mode })
        const root = document.querySelector("[data-adeptus-devtools]")!.shadowRoot!
        panel.replaceEvents(orbit)
        yield* Effect.promise(() => test(root, panel, controls))
      }),
    ),
  )

const eventually = (assert: () => void) => vi.waitFor(assert, { interval: 10 })
const buttons = (root: ShadowRoot, selector: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(selector))
const button = (root: ShadowRoot, label: string, selector = "button") =>
  buttons(root, selector).find((el) => el.textContent?.trim() === label)
const channels = (root: ShadowRoot) => buttons(root, '.cx-row[data-depth="1"]')
const inspector = (root: ShadowRoot) => root.querySelector(".connection-inspector")?.textContent
const query = (root: ShadowRoot) => root.querySelector<HTMLInputElement>('[aria-label="Filter connections"]')!
const choose = (root: ShadowRoot, label: string, value: string) => {
  const select = root.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!
  select.value = value
  select.dispatchEvent(new Event("change", { bubbles: true }))
}
const gap = (root: ShadowRoot) => root.querySelector<HTMLButtonElement>('.cx-activity[data-phase="gap"]')
const press = (el: HTMLElement, key: string) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true }))

describe("Connections panel", () => {
  it.each(["docked", "popout"] as const)("navigates the tree and inspects activity at a commit in %s", (mode) =>
    withPanel(mode, async (root, _panel, controls) => {
      button(root, "Connections", '[role="tab"]')!.click()
      await eventually(() => {
        expect(channels(root)).toHaveLength(2)
        expect(channels(root)[0].getAttribute("aria-expanded")).toBe("false")
        expect(inspector(root)).toContain("12 of 17 replayed")
        expect(root.querySelectorAll(".ch-lane")).toHaveLength(2)
      })
      const sse = () => channels(root)[0]
      sse().focus()
      press(sse(), "ArrowRight")
      await eventually(() => expect(root.querySelectorAll(".cx-attempt")).toHaveLength(2))
      press(sse(), "ArrowDown")
      await eventually(() => expect(root.activeElement?.textContent).toContain("Attempt 1"))
      press(root.activeElement as HTMLElement, "ArrowLeft")
      await eventually(() => expect(root.activeElement).toBe(sse()))
      sse().click()
      await eventually(() => {
        expect(root.querySelector(".cx-attempt")).toBeNull()
        expect(root.querySelector(".ch-route")?.textContent).toContain("/operaciones")
      })
      root.querySelector<HTMLButtonElement>(".ch-route")!.click()
      await eventually(() => {
        expect(inspector(root)).toContain("At commit #4")
        expect(inspector(root)).toContain("Committed in 9 ms")
        expect(inspector(root)).toContain("4 in 2 windows")
        expect(inspector(root)).toContain("1 in 1 window")
        expect(root.querySelectorAll('.cx-tree [data-state="open"]')).toHaveLength(2)
      })
      button(root, "Return to live")!.click()
      await eventually(() => expect(root.querySelectorAll('.cx-tree [data-state="closed"]')).toHaveLength(2))
      expect(controls.command).not.toHaveBeenCalledWith(expect.objectContaining({ _tag: "Travel" }))
      expect(controls.command).not.toHaveBeenCalledWith({ _tag: "Resume" })
    }),
  )

  it.each(["docked", "popout"] as const)("keeps channel totals when inspecting a retry and replay in %s", (mode) =>
    withPanel(mode, async (root, panel) => {
      button(root, "Connections", '[role="tab"]')!.click()
      await eventually(() => expect(channels(root)).toHaveLength(2))
      query(root).value = "attempt=2"
      query(root).dispatchEvent(new Event("input", { bubbles: true }))
      await eventually(() => {
        expect(channels(root)[0].textContent).toContain("12 of 17 received")
        expect(channels(root)[1].textContent).toContain("1 of 2 received")
        expect(root.querySelector(".cx-tree")?.textContent).not.toContain("Attempt 1")
        expect(gap(root)).not.toBeNull()
      })
      choose(root, "Filter by channel", channels(root)[0].dataset.channel!)
      await eventually(() => {
        expect(channels(root)).toHaveLength(1)
        expect(query(root).value).toBe("attempt=2")
        expect(gap(root)).not.toBeNull()
      })
      gap(root)!.click()
      await eventually(() => {
        expect(gap(root)?.getAttribute("aria-pressed")).toBe("true")
        expect(inspector(root)).toContain("1797171888 – 1797171889")
        expect(inspector(root)).toContain("Missing at receipt")
      })
      button(root, "Inspect replay window")!.click()
      await eventually(() => {
        expect(inspector(root)).toContain("12 of 12 replayed")
        expect(inspector(root)).toContain("1797171890 – 1797171901")
        expect(inspector(root)).toContain("42.5 ms")
      })
      button(root, "Inspect preceding gap")!.click()
      await eventually(() => expect(gap(root)?.getAttribute("aria-pressed")).toBe("true"))
      panel.replaceEvents(orbit.slice(-6))
      await eventually(() => {
        expect(channels(root)).toHaveLength(2)
        expect(query(root).value).toBe("")
        expect(root.querySelector<HTMLSelectElement>('[aria-label="Filter by channel"]')?.value).toBe("")
        expect(gap(root)).toBeNull()
        expect(inspector(root)).toContain("Retained")
        expect(inspector(root)).not.toContain("12 of 17")
      })
    }),
  )

  it("follows new mounts under a live filter and restores separate channels with Escape", () =>
    withPanel("popout", async (root, panel) => {
      button(root, "Connections", '[role="tab"]')!.click()
      await eventually(() => expect(channels(root)).toHaveLength(2))
      choose(root, "Live records", "open")
      await eventually(() => expect(root.querySelector(".cx-empty")?.textContent).toContain("No matching channels"))
      for (const channelId of [3, 4]) {
        panel.event(live(19000, "connecting", { scopeId: 2, channelId }))
        panel.event(live(19001, "open", { scopeId: 2, channelId, elapsedMs: 1 }))
      }
      await eventually(() => {
        expect(channels(root)).toHaveLength(2)
        expect(root.querySelector(".cx-scope")?.textContent).toBe("scope #2")
        expect(inspector(root)).toContain("No activity window")
        expect(root.querySelectorAll('.cx-tree [data-transport="sse"]')).toHaveLength(2)
      })
      choose(root, "Live records", "gaps")
      await eventually(() => {
        expect(channels(root)).toHaveLength(1)
        expect(inspector(root)).toContain("1797171888 – 1797171889")
      })
      press(query(root), "Escape")
      await eventually(() => {
        expect(root.querySelectorAll(".cx-mount")).toHaveLength(2)
        expect(root.querySelector<HTMLSelectElement>('[aria-label="Live records"]')?.value).toBe("all")
        expect(channels(root)).toHaveLength(4)
      })
    }))

  it("follows a Timeline gap to the exact transport record and links to Navigation", () =>
    withPanel("popout", async (root) => {
      const row = () => buttons(root, ".span-row").find((el) => el.textContent?.includes("gap · 2 missing"))
      await eventually(() => expect(row()).toBeDefined())
      row()!.click()
      await eventually(() => expect(button(root, "Inspect in Connections")).toBeDefined())
      button(root, "Inspect in Connections")!.click()
      await eventually(() => {
        expect(gap(root)?.getAttribute("aria-pressed")).toBe("true")
        expect(inspector(root)).toContain("1797171888 – 1797171889")
        expect(root.querySelectorAll(".cx-range")).toHaveLength(3)
      })
      button(root, "Inspect replay window")!.click()
      await eventually(() => expect(root.querySelectorAll("button.cx-window")).toHaveLength(4))
      root.querySelector<HTMLButtonElement>('.cx-activity[data-phase="reconnecting"]')!.click()
      await eventually(() => expect(inspector(root)).toContain("14.079 s"))
      button(root, "Open Navigation", ".connection-inspector button")!.click()
      await eventually(() => expect(root.querySelector(".navigation-index")?.textContent).toContain("/operaciones"))
      button(root, "Connections at commit", ".navigation-index button")!.click()
      await eventually(() => expect(inspector(root)).toContain("At commit #4"))
    }))
})
