import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { createServer, preview } from "vite-plus"

const root = fileURLToPath(new URL("../", import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), "orbit-regions-"))
const production = process.env.BUILT === "1"
async function exercise(engine, base) {
  const browser = await engine.launch()
  const errors = []
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    page.on("pageerror", (err) => errors.push(err.message))
    const click = (value) => page.locator('#view [data-router-link="' + value + '"]').click()
    const results = async (id, expected) => {
      await page.locator('[data-case="' + id + '"]').waitFor()
      assert.deepEqual(
        await page.locator("[data-probe]").evaluateAll((nodes) => nodes.map((n) => n.dataset.result)),
        expected,
      )
      assert.match(await page.locator(".code-panel pre").innerText(), /ui\.stream\(/)
    }
    const ready = ["ok", "ok", "ok"]
    const heat = (phase) => page.locator('[data-live-sensor="Temperature"][data-phase="' + phase + '"]')
    await page.goto(base + "regions?example=nested", { timeout: 30000 })
    await page.locator("html[data-app-ready]").waitFor()
    await results("nested", ["ok", "NestedRegion", "NestedRegion"])
    await page.locator('[data-probe="patch"] [data-slot="collapsible-trigger"]').click()
    assert.match(await page.locator('[data-probe="patch"] pre').innerText(), /NestedRegion/)
    await click("owned")
    await results("owned", ["RegionInComponent", "skipped", "RegionInComponent"])
    await click("projected")
    await results("projected", ready)
    await click("parent")
    await heat("loading").waitFor()
    await page.getByRole("button", { name: /Increment/ }).click()
    await page.locator("[data-count]").filter({ hasText: "1" }).waitFor()
    await heat("ready").waitFor()
    assert.equal(await page.locator("[data-count]").textContent(), "1")
    await click("siblings")
    await results("siblings", ready)
    await click("child")
    await heat("ready").waitFor()
    await page.locator('[data-live-sensor="Inclination"][data-phase="loading"]').waitFor()
    await click("grouped")
    await results("grouped", ready)
    await click("parent")
    const group = page.locator(".orbit-group")
    const first = group.locator('[data-live-sensor="Inclination"][data-phase="ready"]')
    await first.waitFor({ state: "attached" })
    assert.equal(await heat("loading").count(), 1)
    assert.equal(await first.isVisible(), false)
    assert.equal(await group.getByRole("status").isVisible(), true)
    await heat("ready").waitFor()
    assert.equal(await first.isVisible(), true)
    await click("fault")
    await heat("failed").waitFor()
    assert.equal(await first.isVisible(), true)
    await page.setViewportSize({ width: 375, height: 812 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.goto(base + "streaming?mode=reverse")
    await page.locator('[data-timing="spectrum"][data-read-count="2"][data-arrival]:not([data-patch])').waitFor()
    assert.equal(await page.locator("[data-timing][data-patch]").count(), 2)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log(engine.name(), "renderer errors, projected state, independent and grouped delivery, mobile timings")
  } finally {
    await browser.close()
  }
}

let server
try {
  server = production
    ? await preview({ root, preview: { port: 5493, open: false }, logLevel: "error" })
    : await createServer({ root, cacheDir, server: { port: 5493, open: false, watch: null }, logLevel: "error" })
  if (!production) await server.listen()
  for (const engine of [chromium, webkit]) await exercise(engine, server.resolvedUrls.local[0])
} finally {
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
