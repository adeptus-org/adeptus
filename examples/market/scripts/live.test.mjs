import assert from "node:assert/strict"
import { after, before, it } from "node:test"
import { startSsr } from "../server.mjs"
import { apiOrigin, feed } from "../test/support/coinbase.ts"
import { catalog, click, detail, inBrowsers, live } from "./browser.mjs"

let ssr
before(async () => {
  ssr = await startSsr(0)
})
after(async () => {
  await ssr?.close()
})

inBrowsers(
  (current) => {
    it("displays live REST data, receives two ticker updates and closes the feed on exit", async (t) => {
      const { page, base } = current()
      const rest = []
      page.on("response", (r) => {
        if (r.url().startsWith(base + "/public-demo/_data/")) rest.push([new URL(r.url()).pathname, r.status()])
      })
      await page.goto(base + catalog)
      await page.getByTestId("catalog").waitFor()
      await click(page.locator(`a[href="${detail}"]`).first())
      await page.locator("[data-testid=trades][data-state=Ready]").waitFor()
      assert.ok((await page.locator("[data-trade-id]").count()) > 0)
      const connected = page.waitForEvent("websocket", (socket) => new URL(socket.url()).origin === feed)
      await click(page.locator(`a[href="${live}"]`).first())
      const socket = await connected
      const ended = socket.waitForEvent("close", { timeout: 35000 })
      // Register a rejection handler if an earlier assertion fails.
      ended.catch(() => {})
      await page.waitForFunction(
        () => Number(document.querySelector('[data-testid="live"]')?.dataset.count) >= 2,
        {},
        { timeout: 25000 },
      )
      const ids = await page.locator("[data-trade-id]").evaluateAll((rows) => rows.map((r) => r.dataset.tradeId))
      assert.ok(new Set(ids).size >= 2, "two different trades are visible")
      await click(page.locator(`a[href="${detail}"]`).first())
      await ended
      for (const path of ["/public-demo/_data/list", "/public-demo/_data/detail", "/public-demo/_data/trades"]) {
        assert.ok(
          rest.some(([url, status]) => url === path && status === 200),
          path,
        )
      }
      t.diagnostic(JSON.stringify({ rest, ids: ids.slice(0, 3) }))
    })

    it("hydrates both the market summary and trades from a direct SSR request", async (t) => {
      const { page } = current()
      const asked = []
      page.on("request", (r) => {
        if (new URL(r.url()).origin === apiOrigin) asked.push(r.url())
      })
      const response = await page.goto(`http://localhost:${ssr.port}` + detail)
      assert.equal(response.status(), 200)
      const payload = JSON.parse(await page.locator("#router-state").textContent())
      assert.equal(payload.rendered, true)
      assert.equal(payload.screen, "Ready")
      await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
      await page.locator("[data-testid=trades][data-state=Ready] [data-trade-id]").first().waitFor()
      assert.deepEqual(asked, [])
      t.diagnostic(
        JSON.stringify({
          first: payload.entries.map((e) => e.query),
          pending: payload.pending,
          late: await page.locator("[data-router-late]").count(),
        }),
      )
    })
  },
  { liveProvider: true },
)
