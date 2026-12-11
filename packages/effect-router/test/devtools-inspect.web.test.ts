// @vitest-environment happy-dom
import { Context, Effect, Option, Result, SubscriptionRef } from "effect"
import { describe, expect, it } from "vitest"
import * as Template from "../src/renderer/template/Template"
import { mountDescription } from "../src/renderer/template/TemplateDom"
import { enableInspection, inspectElement, isInspectionEnabled } from "../src/renderer/template/Inspect"
import { pageResources, Region } from "../src/renderer/template/Nodes"
import type { ViewTools } from "../src/dom/DomView"
import type { ResourceState } from "../src/core/route/Route"

interface CounterService {
  readonly count: SubscriptionRef.SubscriptionRef<number>
}
const Counter = Context.Service<CounterService>("test/Counter")

const makeTools = (services: Context.Context<never>, signal: AbortSignal): ViewTools => ({
  document,
  signal,
  services,
  run: (eff) => {
    void Effect.runPromise(eff)
  },
  reload: () => {},
  retryResource: () => {},
  navigate: () => {},
  back: () => {},
  forward: () => {},
  urlAt: () => new URL("http://localhost/"),
  link: () => "/",
  store: {} as ViewTools["store"],
})

describe("devtools live component, ref, and region inspection", () => {
  it("inspects and live-edits component props, SubscriptionRefs, Page.ref remount, and ui.stream suspend/error", async () => {
    expect(isInspectionEnabled()).toBe(false)
    const release = enableInspection()
    expect(isInspectionEnabled()).toBe(true)

    try {
      const countRef = await Effect.runPromise(SubscriptionRef.make(3))
      const services = Context.make(Counter, { count: countRef }) as unknown as Context.Context<never>
      const ui = Template.uiIn(services)

      let refMounts = 0
      const focusRef = Template.ref<HTMLDivElement, { readonly label: string }>()((_el, _capture) =>
        Effect.sync(() => {
          refMounts += 1
        }),
      )

      const Badge = Template.component(
        {
          uses: { counter: Counter },
          follows: ({ counter }) => ({ count: counter.count }),
        },
        (props: { readonly title: string; readonly highlighted: boolean }, _svcs, tui, { count }) =>
          tui.el(
            "section",
            {
              class: props.highlighted ? "badge on" : "badge",
              ref: focusRef({ label: props.title }),
            },
            tui.el("h2", {}, `${props.title}: ${count}`),
          ),
      )

      const resourceSource = { name: "owner", state: { _tag: "Ready", value: "Alice" } as ResourceState<unknown, unknown> }
      const regionNode = new Region(
        {},
        resourceSource,
        () => ui.el("p", { class: "ready" }, "Owner: Alice"),
        (state) => {
          if (state._tag === "Loading") return Effect.succeed(ui.el("p", { class: "skeleton" }, "Loading owner..."))
          if (state._tag === "Failed") return Effect.succeed(ui.el("p", { class: "err" }, "Owner failed!"))
          return Effect.succeed(ui.el("p", { class: "ready" }, "Owner: Alice"))
        },
      )

      const rootTemplate = ui.el("main", {}, Badge(ui, { title: "Atlas", highlighted: false }), regionNode)
      pageResources.set(rootTemplate, new Set([resourceSource]))

      const described = Result.getOrThrow(
        Template.describe(rootTemplate, { render: Option.none(), prefix: "t", cache: Option.none() }),
      )

      const controller = new AbortController()
      const mounted = mountDescription(makeTools(services, controller.signal), Option.none(), described.node)
      const rootEl = mounted.root as HTMLElement
      document.body.append(rootEl)

      expect(rootEl.querySelector("h2")?.textContent).toBe("Atlas: 3")
      expect(refMounts).toBe(1)
      expect(rootEl.querySelector(".ready")?.textContent).toBe("Owner: Alice")

      // 1. Inspect the inner <h2> — finds ancestor Component + Ref
      const h2 = rootEl.querySelector("h2")!
      const inspCmp = inspectElement(rootEl, h2)
      expect(Option.isSome(inspCmp.component)).toBe(true)
      expect(Option.isSome(inspCmp.ref)).toBe(true)

      const cmp = Option.getOrThrow(inspCmp.component)
      expect(cmp.uses).toEqual(["counter"])
      expect(cmp.getProps()).toEqual({ title: "Atlas", highlighted: false })
      expect(cmp.getFollows()).toEqual({ count: 3 })

      // Live-edit props -> DOM updates immediately
      cmp.setProps({ title: "Orion", highlighted: true })
      cmp.redraw()
      expect(cmp.hasPropOverride()).toBe(true)
      expect(rootEl.querySelector("h2")?.textContent).toBe("Orion: 3")
      expect(rootEl.querySelector("section")?.getAttribute("class")).toBe("badge on")

      // Live-edit SubscriptionRef via setFollow -> Effect SubscriptionRef updates & re-renders
      await Effect.runPromise(cmp.setFollow("count", 42))
      await new Promise((r) => setTimeout(r, 20))
      expect(rootEl.querySelector("h2")?.textContent).toBe("Orion: 42")

      // Reset props -> restores original title while keeping updated SubscriptionRef
      cmp.resetProps()
      cmp.redraw()
      expect(cmp.hasPropOverride()).toBe(false)
      expect(rootEl.querySelector("h2")?.textContent).toBe("Atlas: 42")

      // 2. Remount Page.ref
      const refHandle = Option.getOrThrow(inspCmp.ref)
      expect(refHandle.isActive()).toBe(true)
      expect(refHandle.capture).toEqual({ label: "Atlas" })
      const beforeMounts = refMounts
      refHandle.remount()
      expect(refMounts).toBe(beforeMounts + 1)

      // 3. Inspect stream region -> Suspend (Loading) -> Force Error -> Restore live
      const readyP = rootEl.querySelector(".ready")!
      const inspReg = inspectElement(rootEl, readyP)
      expect(Option.isSome(inspReg.region)).toBe(true)
      const reg = Option.getOrThrow(inspReg.region)
      expect(reg.name).toBe("owner")
      expect(reg.getRealState()).toBe("Ready")
      expect(reg.getOverride()).toBe("live")

      reg.setOverride("loading")
      expect(reg.getOverride()).toBe("loading")
      expect(rootEl.querySelector(".skeleton")?.textContent).toBe("Loading owner...")
      expect(rootEl.querySelector("[data-router-region]")?.getAttribute("data-router-state")).toBe("Loading")

      reg.setOverride("error")
      expect(reg.getOverride()).toBe("error")
      expect(rootEl.querySelector(".err")?.textContent).toBe("Owner failed!")
      expect(rootEl.querySelector("[data-router-region]")?.getAttribute("data-router-state")).toBe("Failed")

      reg.setOverride("live")
      expect(reg.getOverride()).toBe("live")
      expect(rootEl.querySelector(".ready")?.textContent).toBe("Owner: Alice")
      expect(rootEl.querySelector("[data-router-region]")?.getAttribute("data-router-state")).toBe("Ready")

      controller.abort()
      rootEl.remove()
    } finally {
      release()
      expect(isInspectionEnabled()).toBe(false)
    }
  })
})
