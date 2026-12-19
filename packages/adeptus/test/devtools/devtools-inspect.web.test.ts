// @vitest-environment happy-dom
import { Context, Effect, Option, Result, SubscriptionRef } from "effect"
import { describe, expect, it, vi } from "@effect/vitest"
import { Route } from "../../src"
import * as Template from "../../src/renderer/template/Template"
import { mountDescription } from "../../src/renderer/template/TemplateDom"
import { inspectionContext, inspectionIn, makeInspection, scopedInspection } from "../../src/dom/Inspection"
import { Region } from "../../src/renderer/template/Nodes"
import type { ViewTools } from "../../src/dom/DomView"
import type { ResourceState } from "../../src/core/route/Route"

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
  url: new URL("http://localhost/"),
  linkState: () => {},
  actionState: () => {},
  submitState: () => {},
  onPage: () => {},
  beforePage: () => {},
  follow: () => {},
  retryResource: () => {},
  navigate: () => {},
  back: () => {},
  forward: () => {},
  urlAt: () => Option.some(new URL("http://localhost/")),
  href: () => "/",
  store: { update: () => {}, invalidate: () => {} },
})

describe("devtools live component, ref, and region inspection", () => {
  it("registers distinct screens over HTTP without crypto.randomUUID", ({ onTestFinished }) => {
    const inspection = makeInspection()
    onTestFinished(() => {
      vi.unstubAllGlobals()
      inspection.dispose()
    })
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
    const fields = {
      getRouteId: () => "home",
      getRealScreen: () => "Ready",
      getOverride: (): "live" => "live",
      setOverride: () => {},
    }
    const root = document.createElement("main")
    const first = inspection.registerScreen(root, fields)
    expect(inspection.registerScreen(root, fields).id).toBe(first.id)
    expect(inspection.registerScreen(document.createElement("main"), fields).id).not.toBe(first.id)
  })

  it.live(
    "inspects and live-edits component props, SubscriptionRefs, Page.ref remount, and ui.stream suspend/error",
    () =>
      Effect.gen(function* () {
        const inspection = makeInspection()
        expect(inspectionIn(Context.empty())).toBeUndefined()
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            inspection.dispose()
            expect(inspection.listMountedComponents()).toEqual([])
          }),
        )

        const countRef = yield* SubscriptionRef.make(3)
        const services = Context.make(Counter, { count: countRef }).pipe(Context.merge(inspectionContext(inspection)))
        const ui = Template.uiIn(services)

        let refMounts = 0
        const focusRef = Template.ref<HTMLElement, { readonly label: string }>()((_el, _capture) =>
          Effect.sync(() => {
            refMounts += 1
          }),
        )

        const Badge = Template.component(
          {
            name: "Badge",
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

        const resourceSource = {
          name: "owner",
          state: { _tag: "Ready", value: "Alice" } as ResourceState<unknown, unknown>,
        }
        const regionNode = new Region(
          {},
          resourceSource,
          () => ui.el("p", { class: "ready" }, "Owner: Alice"),
          (state) => {
            if (state._tag === "Loading") return Effect.succeed(ui.el("p", { class: "skeleton" }, "Loading owner..."))
            if (state._tag === "Failed") return Effect.succeed(ui.el("p", { class: "err" }, "Owner failed!"))
            return Effect.succeed(ui.el("p", { class: "ready" }, "Owner: Alice"))
          },
          false,
        )

        const rootTemplate = {
          ...ui.el("main", {}, Badge(ui, { title: "Atlas", highlighted: false }), regionNode),
          resources: new Set([resourceSource]),
        }

        const described = Result.getOrThrow(
          Template.describe(rootTemplate, {
            inspecting: true,
            render: Option.none(),
            prefix: "t",
            cache: Option.none(),
          }),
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
        const inspCmp = inspection.inspectElement(rootEl, h2)
        expect(Option.isSome(inspCmp.component)).toBe(true)
        expect(Option.isSome(inspCmp.ref)).toBe(true)

        const cmp = Option.getOrThrow(inspCmp.component)
        expect(cmp.name).toBe("Badge")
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
        yield* cmp.setFollow("count", 42)
        yield* Effect.sleep("20 millis")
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
        const inspReg = inspection.inspectElement(rootEl, readyP)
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
      }),
  )
})

it.effect("isolates nested inspectors sharing the same route id and cleans only the closed scope", () =>
  Effect.gen(function* () {
    const outer = document.createElement("main")
    const inner = document.createElement("article")
    outer.append(inner)
    document.body.append(outer)
    const fields = {
      routeId: "home",
      getData: () => null,
      getOriginalData: () => null,
      hasDataOverride: () => false,
      setData: () => {},
      resetData: () => {},
      getParams: () => ({}),
      getSearch: () => ({}),
      redraw: () => {},
    }
    yield* Effect.addFinalizer(() => Effect.sync(() => outer.remove()))
    const host = yield* scopedInspection
    const a = host.registerTemplate(outer, fields)
    const guest = yield* Effect.scoped(
      Effect.gen(function* () {
        const child = yield* scopedInspection
        const b = child.registerTemplate(inner, fields)
        expect(Option.getOrThrow(child.findTemplateByRouteId("home"))).toBe(b)
        expect(Option.getOrThrow(host.findTemplateByRouteId("home"))).toBe(a)
        expect(Option.getOrThrow(host.inspectElement(outer, inner).template)).toBe(a)
        expect(Option.isNone(child.getTemplateById(a.id))).toBe(true)
        expect(Option.isNone(host.getTemplateById(b.id))).toBe(true)
        return child
      }),
    )
    expect(guest.listMountedTemplates()).toEqual([])
    expect(host.listMountedTemplates()).toEqual([a])
  }),
)

it.effect("drops stale handles when a template reuses a former component and ref's DOM node", () =>
  Effect.gen(function* () {
    const inspection = makeInspection()
    const controller = new AbortController()
    const count = yield* SubscriptionRef.make(1)
    const services = Context.make(Counter, { count }).pipe(Context.merge(inspectionContext(inspection)))
    const tools = makeTools(services, controller.signal)
    const mounts: Array<AbortSignal> = []
    const track = Template.ref<HTMLElement>()((_el, _tools, signal) =>
      Effect.sync(() => {
        mounts.push(signal)
      }),
    )
    const Badge = Template.component(
      { uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count }) },
      (_props, _services, ui, now) => ui.el("section", { ref: track() }, String(now.count)),
    )
    const route = Route.define({ id: "counter", load: () => Effect.succeed(true) })
    const view = Template.template(route, ({ data }, ui) => (data ? Badge(ui, {}) : ui.el("section", {}, "plain")))
    const describe = (data: boolean) =>
      Result.getOrThrow(
        Template.describe(
          view.describe({
            data,
            params: {},
            resources: {},
            search: {},
            url: tools.url,
            href: tools.href,
            services,
            under: { href: "/", routeId: route.id, params: {} },
            routeId: route.id,
            dataKey: route.cacheKey({ params: {}, url: tools.url }),
          }),
          { inspecting: true, render: Option.none(), prefix: "test", cache: Option.none() },
        ),
      ).node
    const mounted = mountDescription(tools, Option.none(), describe(true))
    document.body.append(mounted.root)
    const root = document.body.lastElementChild!
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        controller.abort()
        root.remove()
        inspection.dispose()
      }),
    )
    const handles = inspection.inspectElement(root, root)
    const component = Option.getOrThrow(handles.component)
    expect(component.identity).toEqual({ kind: "position", value: "0", local: false })
    const ref = Option.getOrThrow(handles.ref)
    const template = Option.getOrThrow(handles.template)
    component.redraw()
    expect(Option.getOrThrow(inspection.inspectElement(root, root).template).id).toBe(template.id)
    mounted.update(describe(false), true)
    expect(document.body.lastElementChild).toBe(root)
    expect(mounts[0]?.aborted).toBe(true)
    expect(inspection.inspectElement(root, root)).toMatchObject({ component: Option.none(), ref: Option.none() })
    expect(inspection.getComponentById(component.id)).toEqual(Option.none())
    expect(inspection.getRefById(ref.id)).toEqual(Option.none())
    expect(inspection.getComponentRedrawStats(root).total).toBe(0)
    component.redraw()
    yield* component.setFollow("count", 42)
    ref.remount()
    expect(SubscriptionRef.getUnsafe(count)).toBe(1)
    expect(root.textContent).toBe("plain")
    expect(mounts).toHaveLength(1)
    mounted.update(describe(true), true)
    expect(mounts).toHaveLength(2)
    expect(ref.isActive()).toBe(false)
    ref.remount()
    expect(mounts).toHaveLength(2)
  }),
)

it.effect("carries what an inspector reads on the description, and nothing when none inspects", () =>
  Effect.gen(function* () {
    const services = Context.make(Counter, { count: yield* SubscriptionRef.make(3) })
    const Badge = Template.component(
      { name: "Badge", uses: { counter: Counter }, follows: ({ counter }) => ({ count: counter.count }) },
      (_props, _services, ui, now) => ui.el("b", {}, String(now.count)),
    )
    const root = (inspecting: boolean) => {
      const ui = Template.uiIn(inspecting ? Context.merge(services, inspectionContext(makeInspection())) : services)
      return Result.getOrThrow(
        Template.describe(ui.el("p", {}, Badge(ui, {})), {
          inspecting,
          render: Option.none(),
          prefix: "",
          cache: Option.none(),
        }),
      ).node
    }
    const inspected = root(true).children[0]
    expect(inspected?._tag === "Element" && inspected.inspected?.component?.name).toBe("Badge")
    const plain = root(false).children[0]
    expect(plain?._tag === "Element" && "inspected" in plain).toBe(false)
  }),
)
