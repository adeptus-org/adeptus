import { Effect, Fiber, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { Store } from "@adeptus/core/advanced"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AirQualityQuery, CityWeatherQuery } from "../src/data"
import { weatherReads } from "../src/data.server"
import { render } from "../src/entry.server"
import { CityControls, ShellControls } from "../src/controls"
import { CityStudio, WeatherPrefs } from "../src/services"
import { resolvePart } from "@adeptus/ui"

const template = readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8")
afterEach(() => vi.unstubAllGlobals())

describe("Open-Meteo", () => {
  it("decodes an independent air-quality reading for the selected city", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        current: { us_aqi: 23, pm2_5: 2.4, pm10: 7.1, ozone: 30, uv_index: 4.2 },
      }),
    )
    vi.stubGlobal("fetch", fetch)
    const air = await Effect.runPromise(
      AirQualityQuery.get({ slug: "bogota" }).pipe(Effect.provide(weatherReads), Effect.provide(Store.none)),
    )
    expect(air).toMatchObject({ slug: "bogota", usAqi: 23, pm25: 2.4, uvNow: 4.2 })
    expect(fetch).toHaveBeenCalledOnce()
    const [input, options] = fetch.mock.calls[0]
    const url = new URL(input instanceof Request ? input.url : input)
    expect(url.origin).toBe("https://air-quality-api.open-meteo.com")
    expect(url.searchParams.get("timezone")).toBe("America/Bogota")
    expect(new Headers(options?.headers).get("accept")).toBe("application/json")
  })

  it("aborts a stalled upstream response before returning the city fallback", async () => {
    const entered = Promise.withResolvers<AbortSignal>()
    vi.stubGlobal("fetch", async (_url: URL, init: RequestInit) => {
      const signal = init.signal!
      return new Response(
        new ReadableStream(
          {
            pull(controller) {
              signal.addEventListener("abort", () => controller.error(signal.reason), { once: true })
              entered.resolve(signal)
            },
          },
          { highWaterMark: 0 },
        ),
      )
    })
    await Effect.runPromise(
      Effect.gen(function* () {
        const result = yield* Effect.forkChild(CityWeatherQuery.get({ slug: "zurich" }))
        const signal = yield* Effect.promise(() => entered.promise)
        yield* TestClock.adjust("3500 millis")
        expect(yield* Fiber.join(result)).toMatchObject({ slug: "zurich", source: "fallback" })
        expect(signal.aborted).toBe(true)
      }).pipe(Effect.provide(weatherReads), Effect.provide(Store.none), Effect.provide(TestClock.layer())),
    )
  })
})

describe("weather example: SSR + native @ui-sdk/core connector", () => {
  it("renders the overview page with SSR UI SDK controls", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
    const response = await render(new Request("http://weather.test/"), template)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain("Atmosphere")
    expect(html).toContain("Bogotá")
    expect(html).toContain("Tokyo")
    // UI SDK SegmentedControl + Switch SSR ARIA attributes
    expect(html).toContain('data-slot="segmented-control"')
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-checked="true"')
  })

  it("renders the city studio with SSR Tabs, Slider, and streamed Accordion + Air Quality", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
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
    expect(html).toContain("Air Quality Index")
  })

  it("answers an unknown city with 404 and its error screen, without calling Open-Meteo", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 503 }))
    vi.stubGlobal("fetch", fetch)
    const response = await render(new Request("http://weather.test/city/atlantis"), template)
    expect(response.status).toBe(404)
    expect(await response.text()).toContain("atlantis")
    expect(
      fetch.mock.calls.every(([input]) => !String(input instanceof Request ? input.url : input).includes("atlantis")),
    ).toBe(true)
  })

  it("renders the requested tab before hydration with stable tab and panel ids", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
    const response = await render(new Request("http://weather.test/city/zurich?tab=daily"), template)
    const html = await response.text()
    const selected = html.match(/<button[^>]*aria-selected="true"[^>]*>/g)
    expect(selected).toHaveLength(1)
    expect(selected?.[0]).toContain('id="weather-zurich-forecast-tab-daily"')
    expect(html).toContain('id="weather-zurich-forecast-panel-daily"')
  })

  it("updates the same preferences from the shell controls", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const prefs = yield* WeatherPrefs
          const controls = yield* ShellControls

          expect(yield* SubscriptionRef.get(prefs.unit)).toBe("C")
          controls.unitControl.instance.api.setValue("F")
          expect(yield* SubscriptionRef.get(prefs.unit)).toBe("F")

          expect(yield* SubscriptionRef.get(prefs.cinema)).toBe(true)
          controls.cinemaSwitch.instance.api.setChecked(false)
          expect(yield* SubscriptionRef.get(prefs.cinema)).toBe(false)

          const before = resolvePart(controls.cityDialog, "content")
          expect(before.present).toBe(false)
          controls.cityDialog.instance.api.setOpen(true)
          const after = resolvePart(controls.cityDialog, "content")
          expect(after.present).toBe(true)
        }).pipe(Effect.provide(ShellControls.layer)),
      ),
    )
  })

  it("keeps hour selection in CityStudio and accordion expansion in its control", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const studio = yield* CityStudio
          const controls = yield* CityControls

          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(0)
          yield* studio.setHour(14)
          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(14)

          controls.scrubber.instance.api.setValue(21)
          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(21)
          yield* studio.setHour(33)
          expect(yield* SubscriptionRef.get(studio.selectedHour)).toBe(23)

          expect(controls.accordion.instance.api.getValue()).toEqual(["day-0"])
          controls.accordion.instance.api.setValue(["day-2"])
          expect(controls.accordion.instance.api.getValue()).toEqual(["day-2"])
        }).pipe(Effect.provide(CityControls.layer("zurich"))),
      ),
    )
  })
})
