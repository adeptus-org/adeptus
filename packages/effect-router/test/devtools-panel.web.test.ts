// @vitest-environment happy-dom
// Browser UI tests for the redesigned Shadow DOM DevTools panel (docked & pop-out):
// grouped Timeline, Gantt, colored-tick scrubber + State diff, Cache dependency diagram,
// Lab rule builder + toggles, Routes tree + Hydration, and Pop-out multi-tab chrome.
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import * as Panel from "../src/devtools/Panel"
import type { RouterInspectionSnapshot } from "../src/core/inspector/Inspector"

const sampleSnapshot: RouterInspectionSnapshot = {
  href: "/projects/42/edit",
  screen: "Ready",
  levels: [
    { routeId: "project", kind: "layout", key: "project:42", guarded: true, serviceKeys: ["app/Auth"] },
    { routeId: "project.edit", kind: "page", key: "project-edit:42", guarded: false, serviceKeys: [] },
  ],
  routes: [
    { id: "project", path: "/projects/:id" },
    { id: "project.edit", path: "/projects/:id/edit" },
  ],
  cache: [
    { key: "project:42", stale: false, freshLeftMillis: 17000, usableLeftMillis: 30000, builtFrom: ["session"], dependents: ["projects"], families: ["project"], retained: true, version: "v1" },
  ],
  optimistic: [
    { key: "project:42", epoch: 7, depth: 1, runs: [{ id: 4, kept: false }], base: { name: "Atlas" }, shown: { name: "Atlas v2" } },
  ],
  held: [],
  rules: [],
}

describe("devtools redesigned panel UI", () => {
  it("renders docked grouped timeline, time-travel banner + state diff, Cache diagram, Lab, and Routes", async () => {
    const simulated: Array<string> = []
    const chaosRules: Array<unknown> = []
    let travelledTo: number | undefined

    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const panel = yield* Panel.mount(document, {
        invalidate: () => {},
        simulateInvalidate: (key) => { simulated.push(key) },
        reload: () => {},
        travel: (seq) => { travelledTo = seq },
        resume: () => { travelledTo = undefined },
        diffAt: (from, to) => [{ path: "screen.href", before: from === 0 ? "/" : "/a", after: `/step-${to}` }],
        recording: () => {},
        vitestTest: () => {},
        setChaosRule: (rule) => { chaosRules.push(rule) },
      }, { open: true, mode: "docked" })

      panel.event({ _tag: "NavigationStarted", seq: 1, at: 100, navigation: 1 as never, href: "/projects/42/edit", kind: "push", by: "initial", origin: "server" })
      panel.event({ _tag: "HydrationDecided", seq: 2, at: 105, render: "r1", href: "/projects/42/edit", adopted: true, reason: "adopted", entries: 2, pending: 0, origin: "client" })
      panel.event({ _tag: "LoaderEnded", seq: 3, at: 145, route: "project.edit" as never, key: "project:42", outcome: "success", millis: 40 })
      panel.snapshot(sampleSnapshot)

      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 25)))

      const host = document.querySelector("[data-effect-router-devtools]")!
      const shadow = host.shadowRoot!
      expect(shadow.textContent).toContain("INITIAL")
      expect(shadow.textContent).toContain("SSR")
      expect(shadow.textContent).toContain("Commit waited on")
      expect(shadow.textContent).toContain("adopted")
      expect(shadow.textContent).toContain("2 entries")

      // Click a tick in the colored-tick scrubber -> enters time-travel mode with banner & State diff
      const ticks = shadow.querySelectorAll<HTMLElement>(".tick")
      expect(ticks.length).toBeGreaterThan(0)
      ticks[1]!.click()
      expect(travelledTo).toBe(2)
      expect(shadow.textContent).toContain("Showing the screen as it was at #2")
      expect(shadow.textContent).toContain("State diff")
      expect(shadow.textContent).toContain("/step-2")

      // Switch to Cache tab, expand row, and click Simulate
      const tabs = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button.tab"))
      tabs.find((b) => b.textContent?.startsWith("Cache"))!.click()
      expect(shadow.textContent).toContain("1 entries")
      shadow.querySelector<HTMLElement>(".cache-row")!.click()
      expect(shadow.textContent).toContain("BUILT FROM")
      expect(shadow.textContent).toContain("DEPENDENTS")
      const simBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.includes("Simulate"))!
      simBtn.click()
      expect(simulated).toEqual(["project:42"])

      // Switch to Lab tab and add a Chaos rule
      tabs.find((b) => b.textContent?.startsWith("Lab"))!.click()
      expect(shadow.textContent).toContain("Optimistic overlays")
      const addRuleBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "Add rule")!
      addRuleBtn.click()
      expect(chaosRules).toHaveLength(1)

      // Switch to Routes tab
      tabs.find((b) => b.textContent?.startsWith("Routes"))!.click()
      expect(shadow.textContent).toContain("Active branch")
      expect(shadow.textContent).toContain("app/Auth")
      expect(shadow.textContent).toContain("Adopted the server's screen")
    })))
  })

  it("renders pop-out 3-column layout with tab picker, connection lost banner, and Agent rail tab", async () => {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const panel = yield* Panel.mount(document, {
        invalidate: () => {},
        reload: () => {},
        travel: () => {},
        resume: () => {},
        recording: () => {},
        vitestTest: () => {},
      }, { open: true, mode: "popout" })

      panel.setTabs?.(
        [{ tabId: "t1", title: "Atlas", href: "/projects/42/edit", origin: "http://localhost:5174", focused: true, failures: 0, heldCount: 0, eventCount: 3, lastSeen: 1000 }],
        "t1",
        false,
        1000,
      )
      panel.snapshot(sampleSnapshot)
      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 25)))

      const host = document.querySelector("[data-effect-router-devtools]")!
      const shadow = host.shadowRoot!
      expect(shadow.textContent).toContain("App tab went away")
      expect(shadow.textContent).toContain("Pick another tab")

      // Switch to Agent tab in left rail
      const railBtns = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button.rail-btn"))
      railBtns.find((b) => b.textContent?.includes("Agent"))!.click()
      expect(shadow.textContent).toContain("Agent & CLI Bridge")
      expect(shadow.textContent).toContain("/__effect_router/devtools/journal")
    })))
  })
})
