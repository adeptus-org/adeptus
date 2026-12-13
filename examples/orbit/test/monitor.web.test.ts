// @vitest-environment happy-dom
import { Effect, SubscriptionRef } from "effect"
import { Route, Router } from "@adeptus/core"
import { Navigation } from "@adeptus/core/advanced"
import { Page, WebRouter, start } from "@adeptus/core/web"
import { expect, it, vi } from "vitest"
import type { Globe } from "../src/globe"
import { OrbitLive, type SatelliteId } from "../src/live"
import { mapPanel } from "../src/map"
import { telemetry } from "../src/telemetry"

const globe = () =>
  ({
    select: vi.fn(),
    pause: vi.fn(),
    paths: vi.fn(),
    zoom: vi.fn(),
    reset: vi.fn(),
    destroy: vi.fn(),
  }) satisfies Globe
const mountGlobe = vi.fn((_canvas: HTMLCanvasElement) => globe())
vi.mock("../src/globe", () => ({ mountGlobe }))

const shell = Route.define({ id: "shell", provides: [OrbitLive.layer] })
const panels = Route.define({ id: "panels" })
class Lab extends Router.Service<Lab>()(
  "test/orbit/Panels",
  Route.tree([{ path: "/", layout: shell, index: panels }]),
) {}

const panel = (id: string) => {
  const Map = mapPanel(id + "-paths")
  const Graph = telemetry(id + "-metric")
  return (ui: Page.TemplateUI, sat: SatelliteId, key: number) =>
    ui.el("section", { id }, Map(ui, { key, id: sat, orbit: 1 }), Graph(ui, { key: "graph-" + key, id: sat }))
}

it("isolates two monitors on one live service and resets only the replaced panel", async () => {
  const first = panel("first")
  const second = panel("second")
  const selected = Effect.runSync(SubscriptionRef.make<SatelliteId>("aura"))
  const generation = Effect.runSync(SubscriptionRef.make(1))
  const Panels = Page.component({ uses: {}, follows: () => ({ selected, generation }) }, (_, __, ui, now) =>
    ui.el("article", {}, first(ui, now.selected, now.generation), second(ui, "terra", 1)),
  )
  const app = WebRouter.define({
    router: Lab,
    pages: {
      shell: { views: { ready: Page.template(shell, (_, ui) => ui.el("main", { "data-router-outlet": "" })) } },
      panels: { views: { ready: Page.template(panels, (_, ui) => Panels(ui, {})) } },
    },
  })
  const root = document.createElement("main")
  document.body.append(root)
  const running = await start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })
  try {
    await expect.poll(() => mountGlobe.mock.calls.length).toBe(2)
    const [left, right] = mountGlobe.mock.results.map(({ value }) => value)
    const canvas = root.querySelector("#first canvas")
    const click = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click()
    const metrics = () =>
      Array.from(root.querySelectorAll(".metric-choice[aria-checked=true]"), (item) => item.textContent)
    const paths = () => Array.from(root.querySelectorAll("[role=switch]"), (item) => item.getAttribute("aria-checked"))
    expect(metrics()).toEqual(["Señal", "Señal"])
    expect(paths()).toEqual(["true", "true"])
    const ids = Array.from(root.querySelectorAll("[id]"), (el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
    click('#first [aria-label="Acercar"]')
    click('#first [aria-label="Detener órbitas"]')
    click("#first [role=switch]")
    click("#first .metric-choice:nth-child(2)")
    click("#second .metric-choice:nth-child(3)")
    await expect.poll(paths).toEqual(["false", "true"])
    await expect.poll(metrics).toEqual(["Latencia", "Descarga"])
    expect(left.zoom).toHaveBeenCalledWith(1.18)
    expect(right.zoom).not.toHaveBeenCalled()
    expect(left.pause).toHaveBeenLastCalledWith(true)
    expect(left.paths).toHaveBeenLastCalledWith(false)
    expect(right.paths).toHaveBeenLastCalledWith(true)

    Effect.runSync(SubscriptionRef.set(selected, "landsat"))
    await expect.poll(() => canvas?.getAttribute("data-sat")).toBe("landsat")
    expect(root.querySelector("#first canvas")).toBe(canvas)
    expect(left.select).toHaveBeenLastCalledWith("landsat")
    expect(mountGlobe).toHaveBeenCalledTimes(2)
    expect(paths()).toEqual(["false", "true"])
    expect(metrics()).toEqual(["Latencia", "Descarga"])

    Effect.runSync(SubscriptionRef.set(generation, 2))
    await expect.poll(() => mountGlobe.mock.calls.length).toBe(3)
    expect(left.destroy).toHaveBeenCalledTimes(1)
    expect(right.destroy).not.toHaveBeenCalled()
    expect(paths()).toEqual(["true", "true"])
    expect(metrics()).toEqual(["Señal", "Descarga"])
    click('#first [aria-label="Centrar Tierra"]')
    await expect.poll(() => mountGlobe.mock.results[2].value.reset.mock.calls.length).toBe(1)
    expect(left.reset).not.toHaveBeenCalled()
    expect(right.reset).not.toHaveBeenCalled()
  } finally {
    await running.dispose()
    root.remove()
  }
  for (const { value } of mountGlobe.mock.results) expect(value.destroy).toHaveBeenCalledTimes(1)
})
