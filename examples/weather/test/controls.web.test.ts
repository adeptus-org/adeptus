// @vitest-environment happy-dom
import { Effect, Layer, Option } from "effect"
import { Navigation } from "@adeptus/core/advanced"
import { Inspect } from "@adeptus/core/renderer/template"
import { start } from "@adeptus/core/web"
import { afterEach, expect, it, onTestFinished, vi } from "vitest"
import { app } from "../src/app"
import { weatherReads } from "../src/data.server"

afterEach(() => vi.unstubAllGlobals())

const mountCity = async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
  const root = document.createElement("main")
  document.body.append(root)
  const inspection = Inspect.makeInspection()
  const mounted = await start(app, {
    root,
    provide: weatherReads,
    devtools: Layer.succeed(Inspect.Inspection, inspection),
    navigation: Navigation.layerMemory("https://weather.test/city/zurich"),
  })
  onTestFinished(async () => {
    await mounted.dispose()
    inspection.dispose()
    root.remove()
  })
  await expect.poll(() => root.querySelector(".hero-city")).not.toBeNull()
  return { mounted, inspection, root }
}

it("reflects edits from the stage inspector in every control and accepts the next interaction", async () => {
  const { inspection, root } = await mountCity()
  const stage = () => Option.getOrThrow(inspection.inspectElement(root, root.querySelector(".hero-city")!).component)
  const checked = (selector: string) => root.querySelector(`${selector}[aria-checked=true]`)?.textContent
  const slider = () => root.querySelector<HTMLInputElement>(".ui-slider input")!
  expect(stage().name).toBe("AtmosphericStage")
  expect(checked(".seg-item")).toBe("°C")
  const unit = root.querySelector<HTMLButtonElement>(".seg-item")!

  await Effect.runPromise(stage().setFollow("unit", "F"))
  await expect.poll(() => checked(".seg-item")).toBe("°F")
  expect(root.querySelector(".hero-temp")?.textContent).toContain("°F")
  expect(root.querySelector(".seg-item")).toBe(unit)

  await Effect.runPromise(stage().setFollow("cinema", false))
  await expect.poll(() => root.querySelector(".ui-switch")?.getAttribute("aria-checked")).toBe("false")
  expect(root.querySelector(".app-shell")?.getAttribute("data-cinema")).toBe("off")

  await Effect.runPromise(stage().setFollow("override", "snow"))
  await expect.poll(() => checked(".sim-item")).toBe("Nieve")
  expect(root.querySelector(".hero-stage")?.getAttribute("data-atmosphere")).toBe("snow")

  await Effect.runPromise(stage().setFollow("hour", 12))
  await expect.poll(() => slider().value).toBe("12")
  expect(root.querySelectorAll(".hour-tile")[12]?.classList.contains("is-selected")).toBe(true)

  unit.click()
  root.querySelector<HTMLButtonElement>(".ui-switch")!.click()
  root.querySelector<HTMLButtonElement>(".sim-item")!.click()
  root.querySelector<HTMLButtonElement>(".tick-btn")!.click()
  await expect.poll(() => stage().getFollows()).toMatchObject({ unit: "C", cinema: true, override: "auto", hour: 0 })
  await expect.poll(() => slider().value).toBe("0")
  expect(checked(".seg-item")).toBe("°C")
  expect(checked(".sim-item")).toBe("Auto")
  expect(root.querySelector(".ui-switch")?.getAttribute("aria-checked")).toBe("true")
})

it("navigates once on tab activation, including arrow keys, and follows history", async () => {
  const { root, mounted } = await mountCity()
  const selected = () => root.querySelector<HTMLButtonElement>(".ui-tab[aria-selected=true]")!
  await expect.poll(() => selected()?.textContent).toContain("Por hora")
  selected().focus()
  selected().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))
  await expect.poll(() => mounted.snapshot().screen.href).toBe("/city/zurich?tab=daily")
  await expect.poll(() => selected().textContent).toContain("7 días")
  root.querySelectorAll<HTMLButtonElement>(".ui-tab")[2].click()
  await expect.poll(() => mounted.snapshot().screen.href).toBe("/city/zurich?tab=air")
  await expect.poll(() => selected().textContent).toContain("aire")
  await mounted.back()
  await expect.poll(() => selected().textContent).toContain("7 días")
  await mounted.back()
  await expect.poll(() => selected().textContent).toContain("Por hora")
})

it("retains the studio on tab changes, resets it for another city and keeps the shell preferences", async () => {
  const { mounted, inspection, root } = await mountCity()
  const stage = () => Option.getOrThrow(inspection.inspectElement(root, root.querySelector(".hero-city")!).component)
  const selected = (selector: string) => root.querySelector(`${selector}[aria-checked=true]`)?.textContent
  const hour = () => root.querySelector<HTMLInputElement>(".ui-slider input")?.value

  await Effect.runPromise(stage().setFollow("unit", "F"))
  await Effect.runPromise(stage().setFollow("override", "snow"))
  await Effect.runPromise(stage().setFollow("hour", 12))
  await expect.poll(hour).toBe("12")
  await expect.poll(() => selected(".sim-item")).toBe("Nieve")
  await expect.poll(() => selected(".seg-item")).toBe("°F")

  await mounted.navigate("/city/zurich?tab=daily")
  await expect.poll(() => root.querySelector(".ui-tab[aria-selected=true]")?.textContent).toContain("7 días")
  expect(root.querySelector(".ui-tab[aria-selected=true]")?.id).toBe("weather-zurich-forecast-tab-daily")
  expect(hour()).toBe("12")
  expect(selected(".sim-item")).toBe("Nieve")

  await mounted.navigate("/city/sydney")
  await expect.poll(() => root.querySelector(".hero-city")?.textContent).toContain("Sídney")
  expect(stage().getFollows()).toMatchObject({ unit: "F", override: "auto", hour: 0 })
  expect(root.querySelector(".ui-tab[aria-selected=true]")?.id).toBe("weather-sydney-forecast-tab-hourly")
  expect(hour()).toBe("0")
  expect(selected(".sim-item")).toBe("Auto")
  expect(selected(".seg-item")).toBe("°F")
  expect(root.querySelector(".hero-temp")?.textContent).toContain("°F")
})
