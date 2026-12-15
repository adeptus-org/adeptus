// Exercise the real inspector and the example on an isolated Vite server.
// The demo's weather fallback keeps the test independent from external APIs.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { createServer } from "vite-plus"

const root = fileURLToPath(new URL("../", import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), "weather-controls-"))
const request = globalThis.fetch

async function exercise(engine, address) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1570, height: 920 } })
    const issues = []
    page.setDefaultTimeout(8000)
    page.on("pageerror", (error) => issues.push(error.message))
    page.on("console", (message) => {
      if (message.type() === "error" || message.text().includes("[ui-sdk]")) issues.push(message.text())
    })
    await page.goto(new URL("/city/sydney", address).href, { timeout: 30000 })
    await page.locator("html[data-app-ready]").waitFor()

    const panel = page.locator("[data-adeptus-devtools]")
    const app = page.locator("#view")
    const detail = panel.locator(".xray-card")
    await panel.locator(".launcher").first().click()
    await panel.getByRole("button", { name: "Pick", exact: true }).click()
    const picker = page.locator("[data-adeptus-picker]")
    await picker.waitFor({ state: "attached" })
    await app.locator("h1.hero-city").click()
    await picker.waitFor({ state: "detached" })
    await detail.locator(".anc-row.on").filter({ hasText: "AtmosphericStage" }).waitFor()

    const row = (name) => detail.locator(".data-row").filter({ has: page.getByText(name, { exact: true }) })
    const edit = async (name, value) => {
      const input = row(name).locator("input")
      await input.fill(value)
      await input.press("Enter")
    }
    const selected = (selector, text) =>
      app
        .locator(selector + '[aria-checked="true"]')
        .filter({ hasText: text })
        .waitFor()

    const first = await app.locator(".seg-item").first().elementHandle()
    await edit("unit", "F")
    await selected(".seg-item", "°F")
    await app.locator(".hero-temp").filter({ hasText: "°F" }).waitFor()
    await edit("override", "snow")
    await selected(".sim-item", "Snow")
    await edit("hour", "12")
    await page.waitForFunction(() => document.querySelector("#view .ui-slider input")?.value === "12")
    await row("cinema").getByRole("switch").click()
    await app.locator('.ui-switch[aria-checked="false"]').waitFor()
    assert.ok(await first.evaluate((element) => element === document.querySelector("#view .seg-item")))

    await first.click()
    await selected(".seg-item", "°C")
    await app.locator(".hero-temp").filter({ hasText: "°C" }).waitFor()
    await panel.getByTitle("Close drawer").click()
    await app.locator(".seg-item").filter({ hasText: "°F" }).click()
    await selected(".seg-item", "°F")
    await app.locator("#weather-sydney-forecast-tab-daily").click()
    await page.waitForURL("**/city/sydney?tab=daily")
    await app.locator('#weather-sydney-forecast-tab-daily[aria-selected="true"]').waitFor()
    await selected(".sim-item", "Snow")
    assert.equal(await app.locator(".ui-slider input").inputValue(), "12")

    await app.locator(".nav-btn").filter({ hasText: "Stations" }).click()
    await app.locator('a.dialog-city-item[href="/city/zurich"]').click()
    await page.waitForURL("**/city/zurich")
    await app.locator('#weather-zurich-forecast-tab-hourly[aria-selected="true"]').waitFor()
    await selected(".sim-item", "Auto")
    assert.equal(await app.locator(".ui-slider input").inputValue(), "0")
    await selected(".seg-item", "°F")
    await app.locator('.ui-switch[aria-checked="false"]').waitFor()
    assert.ok(await first.evaluate((element) => element === document.querySelector("#view .seg-item")))
    assert.deepEqual(issues, [])
    console.log(engine.name(), "DevTools edits, user input and shell/city service lifetimes passed")
  } finally {
    await browser.close()
  }
}

let server
try {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname.endsWith(".open-meteo.com")) return new Response(null, { status: 503 })
    return request(input, init)
  }
  server = await createServer({ root, cacheDir, server: { open: false, port: 5472 }, logLevel: "error" })
  await server.listen()
  for (const engine of [chromium, webkit]) await exercise(engine, server.resolvedUrls.local[0])
} finally {
  globalThis.fetch = request
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
