// @vitest-environment happy-dom
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { NavigationId, RouteId, type Inspector } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import * as Panel from "../src/Panel"
import * as Controls from "../src/Controls"

const panelRoot = () =>
  Option.getOrThrow(Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot))
const click = (shadow: ShadowRoot, selector: string, text = "") =>
  Option.getOrThrow(
    Option.fromUndefinedOr(
      Array.from(shadow.querySelectorAll<HTMLElement>(selector)).find((el) => el.textContent?.includes(text)),
    ),
  ).click()
const visible = (shadow: ShadowRoot, text: string) =>
  Effect.promise(() => vi.waitFor(() => expect(shadow.textContent).toContain(text), { interval: 10 }))

const sampleSnapshot: Inspector.RouterInspectionSnapshot = {
  href: "/projects/42/edit",
  screen: "Ready",
  pending: null,
  origin: null,
  levels: [
    { routeId: "project", kind: "layout", key: "project:42", guarded: true, scoped: true, serviceKeys: ["app/Auth"] },
    { routeId: "project.edit", kind: "page", key: "project-edit:42", guarded: false, scoped: false, serviceKeys: [] },
  ],
  routes: [
    { id: "project", path: "/projects/:id" },
    { id: "project.edit", path: "/projects/:id/edit" },
  ],
  cache: [
    {
      key: "project:42",
      stale: false,
      freshLeftMillis: 17000,
      usableLeftMillis: 30000,
      builtFrom: ["session"],
      dependents: ["projects"],
      families: ["project"],
      retained: true,
      version: "v1",
    },
  ],
  optimistic: [
    {
      key: "project:42",
      epoch: 7,
      depth: 1,
      runs: [{ id: 4, kept: false }],
      base: { name: "Atlas" },
      shown: { name: "Atlas v2" },
    },
  ],
  held: [],
  rules: [],
}

describe("devtools redesigned panel UI", () => {
  it("renders docked grouped timeline, time-travel banner, Cache diagram, Lab, and Routes", async () => {
    const simulated: Array<string> = []
    const chaosRules: Array<unknown> = []
    let travelledTo: number | undefined

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(
            document,
            {
              ...Controls.inert,
              simulateInvalidate: (key) => {
                simulated.push(key)
              },
              command: (command) => {
                if (command._tag === "Travel") travelledTo = command.seq
                if (command._tag === "Resume") travelledTo = undefined
                if (command._tag === "SetChaosRule") chaosRules.push(command.rule)
              },
            },
            { open: true, mode: "docked" },
          )

          panel.event({
            _tag: "NavigationStarted",
            seq: 1,
            at: 100,
            navigation: NavigationId.make(1),
            href: "/projects/42/edit",
            kind: "push",
            by: "initial",
            origin: "server",
          })
          panel.event({
            _tag: "HydrationDecided",
            seq: 2,
            at: 105,
            render: "r1",
            href: "/projects/42/edit",
            adopted: true,
            reason: "adopted",
            entries: 2,
            pending: 0,
            origin: "client",
          })
          panel.event({
            _tag: "LoaderEnded",
            seq: 3,
            at: 145,
            route: RouteId.make("project.edit"),
            key: Store.DataKey.make("project:42"),
            outcome: "success",
            millis: 40,
          })
          panel.snapshot(sampleSnapshot)

          const shadow = panelRoot()
          yield* visible(shadow, "INITIAL")
          yield* visible(shadow, "SSR")
          click(shadow, '.tick[title^="#2 "]')
          yield* visible(shadow, "Showing the screen as it was at #2")
          expect(travelledTo).toBe(2)

          click(shadow, '[role="tab"]', "Cache")
          yield* visible(shadow, "Cache entries")
          click(shadow, ".cache-head", "project:42")
          yield* visible(shadow, "builtFrom: session")
          yield* visible(shadow, "dependents: projects")
          click(shadow, "button", "Simulate cascade")
          expect(simulated).toEqual(["project:42"])

          click(shadow, '[role="tab"]', "Lab")
          yield* visible(shadow, "Optimistic overlays")
          click(shadow, ".net-opt", "3G")
          expect(chaosRules).toHaveLength(1)

          click(shadow, '[role="tab"]', "Routes")
          yield* visible(shadow, "Active levels (2)")
          yield* visible(shadow, "guarded")
          yield* visible(shadow, "adoption selected · 2 entries")
        }),
      ),
    )
  })

  it("renders pop-out 3-column layout with tab picker, connection lost banner, and Agent rail tab", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(
            document,
            {
              ...Controls.inert,
            },
            { open: true, mode: "popout" },
          )

          panel.setTabs(
            [
              {
                tabId: "t1",
                title: "Atlas",
                href: "/projects/42/edit",
                origin: "http://localhost:5174",
                focused: true,
                failures: 0,
                heldCount: 0,
                eventCount: 3,
                lastSeen: 1000,
              },
            ],
            "t1",
            false,
            1000,
          )
          panel.snapshot(sampleSnapshot)
          const shadow = panelRoot()
          yield* visible(shadow, "App tab went away")
          yield* visible(shadow, "Pick another tab")
          click(shadow, '[role="tab"]', "Agent")
          yield* visible(shadow, "MCP endpoint")
          yield* visible(shadow, "/__adeptus/mcp")
        }),
      ),
    )
  })

  it("reports what the open docked drawer covers of the window, and nothing once it closes", async () => {
    const sheetTop = 300
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("sheet")
        ? new DOMRect(0, sheetTop, window.innerWidth, window.innerHeight - sheetTop)
        : new DOMRect(0, 0, 0, 0)
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const panel = yield* Panel.mount(
            document,
            {
              ...Controls.inert,
            },
            { open: true, mode: "docked" },
          )
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(panel.drawer.current()).toBe(window.innerHeight - sheetTop), { interval: 10 }),
          )
          click(panelRoot(), 'button[title="Close drawer"]')
          yield* Effect.promise(() => vi.waitFor(() => expect(panel.drawer.current()).toBe(0), { interval: 10 }))
        }),
      ),
    )
    vi.restoreAllMocks()
  })
})
