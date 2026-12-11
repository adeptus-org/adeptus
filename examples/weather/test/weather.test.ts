import { Effect, SubscriptionRef } from "effect"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { render } from "../src/entry.server"
import { CityStudioUi, WeatherPrefs } from "../src/services"
import { resolvePart } from "effect-router-ui"

const template = readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8")

describe("weather example: SSR + native @ui-sdk/core connector", () => {
  it("renders the overview page with SSR UI SDK controls", async () => {
    const response = await render(new Request("http://weather.test/"), template)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain("Atmósfera")
    expect(html).toContain("Bogotá")
    expect(html).toContain("Tokio")
    // UI SDK SegmentedControl + Switch SSR ARIA attributes
    expect(html).toContain('data-slot="segmented-control"')
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-checked="true"')
  })

  it("renders the city studio with SSR Tabs, Slider, and streamed Accordion + Air Quality", async () => {
    const response = await render(new Request("http://weather.test/city/bogota"), template)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain("Bogotá")
    // UI SDK Tabs + Slider SSR markup
    expect(html).toContain('role="tablist"')
    expect(html).toContain('role="tab"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('data-slot="slider"')
    // Streamed 7-day Accordion & Air Quality resources
    expect(html).toContain('data-slot="accordion"')
    expect(html).toContain("Índice de Calidad del Aire")
  })

  it("wires WeatherPrefs UI SDK primitives to Effect SubscriptionRefs and cleans up on Scope close", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const prefs = yield* WeatherPrefs

          expect(yield* SubscriptionRef.get(prefs.unit)).toBe("C")
          prefs.unitControl.instance.api.setValue("F")
          expect(yield* SubscriptionRef.get(prefs.unit)).toBe("F")

          expect(yield* SubscriptionRef.get(prefs.cinema)).toBe(true)
          prefs.cinemaSwitch.instance.api.setChecked(false)
          expect(yield* SubscriptionRef.get(prefs.cinema)).toBe(false)

          const before = resolvePart(prefs.cityDialog, "content")
          expect(before.present).toBe(false)
          prefs.cityDialog.instance.api.setOpen(true)
          const after = resolvePart(prefs.cityDialog, "content")
          expect(after.present).toBe(true)
        }).pipe(Effect.provide(WeatherPrefs.layer)),
      ),
    )
  })

  it("wires CityStudioUi Slider, Tabs, and Accordion primitives cleanly", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function*() {
          const studio = yield* CityStudioUi

          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(0)
          studio.setHour(14)
          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(14)

          expect(studio.tabs.instance.api.getValue()).toBe("hourly")
          studio.tabs.instance.api.setValue("daily")
          expect(studio.tabs.instance.api.getValue()).toBe("daily")

          expect(studio.accordion.instance.api.getValue()).toEqual(["day-0"])
          studio.accordion.instance.api.setValue(["day-2"])
          expect(studio.accordion.instance.api.getValue()).toEqual(["day-2"])
        }).pipe(Effect.provide(CityStudioUi.layer)),
      ),
    )
  })
})
