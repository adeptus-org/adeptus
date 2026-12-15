// Production App Router against the public provider, including server-rendered detail.
import assert from "node:assert/strict"
import { after, before, it } from "node:test"
import { chromium, webkit } from "playwright"
import { nextSite } from "../comparison/servers.mjs"

let site
before(async () => {
  site = process.env.NEXT_SITE_URL ? { origin: process.env.NEXT_SITE_URL } : await nextSite()
})
after(async () => {
  await site?.close?.()
})

for (const engine of [chromium, webkit]) {
  it(
    `Next.js on ${engine.name()} filters, renders on the server, refreshes, pauses and reconnects`,
    { timeout: 100_000 },
    async (t) => {
      const browser = await engine.launch()
      try {
        const page = await browser.newPage()
        page.setDefaultTimeout(22_000)
        const errors = []
        page.on("pageerror", (error) => errors.push(error.message))
        await page.goto(site.origin + "/public-demo/")
        await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
        const links = page.locator(".markets .pair")
        assert.deepEqual(await links.allTextContents(), ["BTC-USD", "ETH-USD", "SOL-USD"])
        await page.locator('input[name="q"]').fill("BTC")
        await page.getByRole("button", { name: "Filter" }).click()
        await page.waitForFunction(() => document.querySelectorAll(".markets .pair").length === 1)
        assert.equal(new URL(page.url()).searchParams.get("q"), "BTC")
        await links.first().click()
        const firstRow = page.locator('[data-testid="trades"][data-state="Ready"] tr[data-trade-id]').first()
        await firstRow.waitFor()
        assert.equal(await page.locator("h1").textContent(), "BTC-USD")
        // A direct SSR response contains both the critical price and the deferred rows.
        const html = await (await page.request.get(page.url())).text()
        assert.match(html, /data-testid="detail"/)
        assert.match(html, /data-trade-id="\d+"/)
        const refreshed = page.waitForResponse(
          (r) =>
            r.request().headers().rsc === "1" && r.url().includes("/public-demo/item/BTC-USD") && r.status() === 200,
        )
        await page.getByRole("button", { name: "Refresh quote" }).click()
        await refreshed
        await firstRow.waitFor()
        // Listen before clicking to see the real connection open, then close on pause.
        const realSocket = () =>
          page.waitForEvent("websocket", (s) => new URL(s.url()).hostname === "ws-feed.exchange.coinbase.com")
        const priceUpdates = () =>
          page.waitForFunction(() => Number(document.querySelector('[data-testid="live"]')?.dataset.count) >= 2)
        const firstSocket = realSocket()
        await page.getByRole("link", { name: "Watch live" }).click()
        const one = await firstSocket
        await priceUpdates()
        const ids = await page.locator("tr[data-trade-id]").evaluateAll((rows) => rows.map((r) => r.dataset.tradeId))
        assert.ok(new Set(ids).size >= 2)
        const paused = one.waitForEvent("close")
        await page.getByRole("button", { name: "Stop" }).click()
        await paused
        assert.equal(await page.getByTestId("live").getAttribute("data-state"), "paused")
        const nextSocket = realSocket()
        await page.getByRole("button", { name: "Reconnect" }).click()
        const two = await nextSocket
        await priceUpdates()
        const left = two.waitForEvent("close")
        await page.getByRole("link", { name: "All markets" }).click()
        await left
        await page.getByTestId("catalog").waitFor()
        assert.deepEqual(errors, [])
        t.diagnostic(JSON.stringify({ tradeIds: ids.slice(0, 3), socketsClosed: 2 }))
      } finally {
        await browser.close()
      }
    },
  )
}
