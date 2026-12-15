// @vitest-environment happy-dom
import { Array as Arr, Effect, Option } from "effect"
import { constVoid } from "effect/Function"
import type { Inspector } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { Inspect } from "@adeptus/core/renderer/template"
import { describe, expect, it, vi } from "vitest"
import { captureInstances, instanceElement } from "../src/CaptureInstances"
import * as Channel from "../src/Channel"
import type { InstanceSnapshot } from "../src/InstanceSnapshot"
import { instanceTree } from "../src/InstanceTree"
import * as Panel from "../src/Panel"
import * as Commands from "../src/Commands"
import * as Controls from "../src/Controls"

const router: Inspector.RouterInspectionSnapshot = {
  href: "/sydney",
  screen: "Ready",
  pending: null,
  origin: null,
  cache: [],
  optimistic: [],
  held: [],
  rules: [],
  levels: [
    { routeId: "shell", kind: "layout", key: "shell", guarded: false, scoped: true, serviceKeys: ["Preferences"] },
    { routeId: "weather", kind: "page", key: "sydney", guarded: true, scoped: false, serviceKeys: ["Preferences"] },
  ],
}
const sample: InstanceSnapshot = {
  at: 45,
  nodes: [
    { id: "a", name: "Weather", kind: "page", state: "Loading" },
    { id: "b", parent: "a", name: "Map", kind: "component", handleId: "b", follows: ["zoom"] },
    { id: "c", parent: "a", name: "Air", kind: "stream", state: "Failed" },
    { id: "d", parent: "a", name: "UV", kind: "stream", state: "Ready" },
  ],
}
const check = (f: () => void) => Effect.promise(() => vi.waitFor(f, { interval: 10 }))

describe("Mounted instances", () => {
  it("groups handles under providers and keeps guard-only levels free of scopes", () => {
    const inspect = Inspect.makeInspection()
    const page = document.body.appendChild(document.createElement("main"))
    const region = page.appendChild(document.createElement("article"))
    const props = vi.fn()
    try {
      const cmp = inspect.registerComponent(region, {
        name: "Forecast",
        uses: [],
        getProps: props,
        getOriginalProps: props,
        hasPropOverride: () => false,
        setProps: constVoid,
        resetProps: constVoid,
        getFollows: () => ({ zoom: "sensitive" }),
        setFollow: () => Effect.void,
        redraw: constVoid,
      })
      inspect.recordComponentRedraw(region)
      inspect.registerRegion(region, {
        name: "Air",
        regionId: "air",
        getRealState: () => "Failed",
        getOverride: () => "live",
        setOverride: constVoid,
      })
      inspect.registerTemplate(page, {
        routeId: "weather",
        getData: props,
        getOriginalData: props,
        hasDataOverride: () => false,
        setData: constVoid,
        resetData: constVoid,
        getParams: props,
        getSearch: props,
        redraw: constVoid,
      })
      const sydney = Store.DataKey.make("sydney")
      const snapshot = captureInstances(
        inspect,
        router,
        [
          { _tag: "LoaderStarted", seq: 3, at: 3, route: "weather", key: sydney },
          {
            _tag: "LoaderEnded",
            seq: 4,
            at: 4,
            route: "weather",
            key: Store.DataKey.make("zurich"),
            outcome: "failure",
            millis: 1,
          },
          {
            _tag: "LoaderEnded",
            seq: 5,
            at: 5,
            origin: "server",
            route: "weather",
            key: sydney,
            outcome: "success",
            millis: 1,
          },
          {
            _tag: "LoaderEnded",
            seq: 6,
            at: 6,
            route: "shell",
            key: Store.DataKey.make("shell"),
            outcome: "interrupted",
            millis: 1,
          },
        ],
        10,
      )
      expect(props).not.toHaveBeenCalled()
      expect(JSON.stringify(snapshot)).not.toContain("sensitive")
      const [root] = instanceTree(snapshot.nodes, "zOoM")
      expect(root.health).toEqual({ loading: 1, interrupted: 1, failed: 1, ready: 0, subscriptions: 1, redraws: 1 })
      expect(snapshot.nodes.filter((node) => node.kind === "scope")).toHaveLength(1)
      expect(root.children[0].node).toMatchObject({ kind: "scope", name: "Layer scope", services: ["Preferences"] })
      expect(root.children[0].children[0].children[0].children[0].node.id).toBe(cmp.id)
      expect(Option.getOrThrow(instanceElement(inspect, cmp.id))).toBe(region)
      region.remove()
      expect(Option.isNone(instanceElement(inspect, cmp.id))).toBe(true)
      expect(captureInstances(inspect, router, [], 11).nodes.map((n) => n.kind)).toEqual(["layout", "scope", "page"])
    } finally {
      page.remove()
      inspect.dispose()
    }
  })

  it("requests just the chosen tab and sends the snapshot only to the requesting inspector", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const hub = yield* Channel.makeMemoryHub
          const captured = vi.fn()
          const reveal = vi.fn()
          for (const tabId of ["one", "two"]) {
            yield* Channel.attachAppTab(hub.peer(), {
              tabId,
              getSummary: () =>
                Effect.succeed({
                  tabId,
                  title: tabId,
                  href: "/",
                  origin: "",
                  focused: true,
                  failures: 0,
                  heldCount: 0,
                  eventCount: 0,
                  lastSeen: 1,
                }),
              getEvents: () => Effect.succeed([]),
              getHandle: Option.none,
              getInstances: Effect.sync(() => {
                captured(tabId)
                return sample
              }),
              revealInstance: (id) => reveal(tabId, id),
              tools: Commands.noTools,
              onClaimedChange: constVoid,
            })
          }
          const receive = vi.fn()
          const attach = (popoutId: string) =>
            Channel.attachPopout(
              hub.peer(),
              {
                onTabsChanged: constVoid,
                onHistory: constVoid,
                onEvent: constVoid,
                onSnapshot: constVoid,
                onDiff: constVoid,
                onImpacted: constVoid,
                onDockBack: constVoid,
                onInstances: (snapshot) => receive(popoutId, snapshot),
              },
              { popoutId, initialTabId: "one" },
            )
          const panel = yield* attach("first")
          yield* attach("second")
          expect(captured).not.toHaveBeenCalled()
          yield* panel.requestInstances
          yield* check(() => expect(receive).toHaveBeenCalledExactlyOnceWith("first", sample))
          expect(captured).toHaveBeenCalledExactlyOnceWith("one")
          yield* panel.revealInstance("b")
          yield* check(() => expect(reveal).toHaveBeenCalledExactlyOnceWith("one", "b"))
          yield* panel.selectTab("two")
          yield* panel.requestInstances
          yield* check(() => expect(captured).toHaveBeenLastCalledWith("two"))
        }),
      ),
    ))

  const modes: ReadonlyArray<"popout" | "docked"> = ["popout", "docked"]
  for (const mode of modes) {
    it(`searches, expands, and refreshes on demand in ${mode} mode`, () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const requestInstances = vi.fn()
            const revealInstance = vi.fn()
            const panel = yield* Panel.mount(
              document,
              {
                ...Controls.inert,
                requestInstances,
                revealInstance,
              },
              { mode, open: true },
            )
            const shadow = Option.getOrThrow(
              Option.fromNullishOr(document.querySelector("[data-adeptus-devtools]")?.shadowRoot),
            )
            expect(requestInstances).not.toHaveBeenCalled()
            const tabs = shadow.querySelectorAll<HTMLElement>('[role="tab"]')
            Option.getOrThrow(Arr.findFirst(tabs, (t) => t.textContent?.includes("Instances") === true)).click()
            yield* check(() => expect(requestInstances).toHaveBeenCalledTimes(1))
            panel.setInstances(sample)
            const nodes = () => shadow.querySelectorAll<HTMLElement>(".instance-node")
            yield* check(() => expect(nodes()).toHaveLength(4))
            expect(nodes()[1].textContent).toContain("Air")
            expect(nodes()[0].getAttribute("aria-expanded")).toBe("true")
            nodes()[0].querySelector<HTMLElement>(".instance-row")?.click()
            yield* check(() => expect(nodes()[0].getAttribute("aria-expanded")).toBe("false"))
            const input = Option.getOrThrow(
              Option.fromNullOr(shadow.querySelector<HTMLInputElement>(".instance-tools input")),
            )
            input.value = "zoom"
            input.dispatchEvent(new Event("input", { bubbles: true }))
            yield* check(() => expect(nodes()).toHaveLength(2))
            expect(nodes()[0].getAttribute("aria-expanded")).toBe("true")
            expect(nodes()[0].textContent).toContain("1 failed")
            expect(nodes()[1].textContent).toContain("Map")
            expect(requestInstances).toHaveBeenCalledTimes(1)
            shadow.querySelector<HTMLButtonElement>('[aria-label="Refresh instances"]')?.click()
            expect(requestInstances).toHaveBeenCalledTimes(2)
            shadow.querySelector<HTMLButtonElement>('[aria-label="Inspect Map"]')?.click()
            yield* check(() => expect(revealInstance).toHaveBeenCalledExactlyOnceWith("b"))
          }),
        ),
      ))
  }
})
