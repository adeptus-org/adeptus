// Small production smoke with unmodified public endpoints. Network timings are
// recorded for context; the paired benchmark controls network and input data.
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { engines } from "../../examples/market/scripts/engines.mjs"
import { performance } from "node:perf_hooks"
import { comparison } from "./targets.mjs"

const target = comparison(process.argv[2])
const output = resolve(process.env.QA_OUTPUT ?? target.report("live"))
const catalog = "/public-demo/"
const detail = catalog + "item/BTC-USD"
const live = catalog + "live/BTC-USD"
const rows = []
for (const [name, create] of target.sites) {
  const site = await create("https://api.exchange.coinbase.com")
  try {
    for (const engine of engines) {
      const browser = await engine.launch()
      const observed = { name, engine: engine.name(), version: browser.version(), at: new Date().toISOString() }
      try {
        const page = await browser.newPage()
        const started = performance.now()
        const response = await page.goto(site.origin + detail, { waitUntil: "commit" })
        assert.equal(response.status(), 200)
        await page.getByTestId("detail").waitFor()
        observed.detailMs = Math.round(performance.now() - started)
        await page.locator("[data-testid=trades][data-state=Ready] [data-trade-id]").first().waitFor()
        observed.trades = await page.locator("[data-trade-id]").count()
        observed.tradesMs = Math.round(performance.now() - started)
        await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
        const connected = page.waitForEvent("websocket", {
          predicate: (ws) => new URL(ws.url()).hostname === "ws-feed.exchange.coinbase.com",
          timeout: 20000,
        })
        const clicked = performance.now()
        await page
          .locator(`a[href="${live}"]`)
          .first()
          .evaluate((a) => a.click())
        const socket = await connected
        await page.waitForFunction(
          () => Number(document.querySelector("[data-testid=live]")?.dataset.count) >= 2,
          undefined,
          { timeout: 25000 },
        )
        observed.twoTicksMs = Math.round(performance.now() - clicked)
        observed.ticks = await page
          .locator("[data-trade-id]")
          .evaluateAll((rows) => rows.map((r) => r.dataset.tradeId).slice(0, 3))
        assert.ok(new Set(observed.ticks).size >= 2)
        const closed = socket.waitForEvent("close", { timeout: 15000 })
        await page
          .locator('a[href="/public-demo/"]')
          .first()
          .evaluate((a) => a.click())
        await closed
        await page.getByTestId("catalog").waitFor()
        observed.status = "pass"
      } catch (error) {
        observed.status = "fail"
        observed.error = String(error)
        process.exitCode = 1
      } finally {
        await browser.close()
      }
      rows.push(observed)
      console.log(observed)
    }
  } finally {
    await site.close()
  }
}
await mkdir(dirname(output), { recursive: true })
await writeFile(output, JSON.stringify(rows, null, 2) + "\n")
console.log(output)
