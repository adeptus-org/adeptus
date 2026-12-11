// @vitest-environment happy-dom
// Browser UI tests for the Shadow DOM DevTools panel: tabs, incremental timeline,
// time-travel scrubber + state diff, SSR origin badges, cache cascade simulation, and Chaos Lab.
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import * as Panel from "../src/devtools/Panel"
import type { RouterInspectionSnapshot } from "../src/core/inspector/Inspector"

describe("devtools panel UI", () => {
  it("renders incremental timeline, SSR badges, scrubber state diff, and all 4 tabs", async () => {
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
      }, { open: true })

      panel.event({ _tag: "NavigationStarted", seq: 1, at: 100, navigation: 1 as never, href: "/ssr", kind: "push", by: "initial", origin: "server" })
      panel.event({ _tag: "HydrationDecided", seq: 2, at: 105, render: "r1", href: "/ssr", adopted: true, reason: "adopted", entries: 2, pending: 0, origin: "client" })
      panel.event({ _tag: "LoaderEnded", seq: 3, at: 145, route: "home" as never, key: "home", outcome: "success", millis: 40 })

      const snapshot: RouterInspectionSnapshot = {
        href: "/ssr",
        screen: "Ready",
        levels: [{ routeId: "home", kind: "page", key: "home", guarded: true, serviceKeys: ["app/Auth"] }],
        cache: [{ key: "home", stale: false, freshLeftMillis: 5000, usableLeftMillis: 10000, builtFrom: ["base"], dependents: [], families: [], retained: true, version: "v1" }],
        optimistic: [{ key: "home", epoch: 1, depth: 1, runs: [{ id: 1, kept: false }], base: 1, shown: 2 }],
        held: [],
        rules: [],
      }
      panel.snapshot(snapshot)

      // Flush requestAnimationFrame
      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 25)))

      const host = document.querySelector("[data-effect-router-devtools]")!
      const shadow = host.shadowRoot!
      expect(shadow.textContent).toContain("SSR")
      expect(shadow.textContent).toContain("adopted (2 entries)")
      expect(shadow.textContent).toContain("vitest")

      // Scrub time-travel to seq 2 and verify State Diff box appears
      const range = shadow.querySelector<HTMLInputElement>("input[type=range]")!
      range.value = "2"
      range.dispatchEvent(new Event("input"))
      expect(travelledTo).toBe(2)
      expect(shadow.textContent).toContain("screen.href")
      expect(shadow.textContent).toContain("/step-2")

      // Switch to Cache tab and click simulate
      const tabs = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button.tab"))
      tabs.find((b) => b.textContent === "Cache")!.click()
      expect(shadow.textContent).toContain("Cache Dependency Graph (1)")
      expect(shadow.textContent).toContain("builtFrom → base")
      const simBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button.chip")).find((b) => b.textContent === "simulate")!
      simBtn.click()
      expect(simulated).toEqual(["home"])

      // Switch to Chaos & Opt tab and verify optimistic overlay + adding a chaos rule
      tabs.find((b) => b.textContent === "Chaos & Opt")!.click()
      expect(shadow.textContent).toContain("Optimistic Overlays (1)")
      const addRuleBtn = Array.from(shadow.querySelectorAll<HTMLButtonElement>("button.chip")).find((b) => b.textContent === "+ rule")!
      addRuleBtn.click()
      expect(chaosRules).toHaveLength(1)

      // Switch to Routes & SSR tab
      tabs.find((b) => b.textContent === "Routes & SSR")!.click()
      expect(shadow.textContent).toContain("Active Route Branch (/ssr · Ready)")
      expect(shadow.textContent).toContain("app/Auth")
      expect(shadow.textContent).toContain("1 server events")
    })))
  })
})
