import assert from "node:assert/strict"
import { it } from "node:test"
import { createServer } from "node:http"
import { feed, product, trade } from "../test/support/coinbase.ts"
import { catalog, click, detail, inBrowsers, live } from "./browser.mjs"

inBrowsers((current) => {
  it(
    "waits for a split SSR payload and hydrates before the document finishes loading",
    { timeout: 25000 },
    async () => {
      const { page, base, fixtures } = current()
      const calls = fixtures()
      const sending = Promise.withResolvers()
      // Hold the document open while Vite serves the real async entry and its dependencies.
      const server = createServer((request, response) => {
        if (request.url !== catalog) return response.writeHead(404).end()
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        // Force early evaluation independently of each engine's async module scheduling.
        response.write(`<!DOCTYPE html><html><head><script>
        import("${base}/src/entry.client.ts").then(() => { document.documentElement.dataset.bundleEvaluated = "" })
      </script></head><body><header>Adeptus</header><!--${" ".repeat(4096)}-->`)
        sending.resolve(response)
      })
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
      try {
        // Check parser progress with a timer: the first animation frame can wait for paint.
        const wait = (predicate) => page.waitForFunction(predicate, undefined, { polling: 20 })
        await page.goto(`http://127.0.0.1:${server.address().port}${catalog}`, { waitUntil: "commit" })
        const response = await sending.promise
        await wait(() => document.documentElement.hasAttribute("data-bundle-evaluated"))
        assert.equal(await page.evaluate(() => document.getElementById("view") === null), true)
        const state = JSON.stringify({
          href: catalog,
          render: "split-test",
          identity: "",
          status: 200,
          screen: "Ready",
          routeId: "/public-demo/",
          rendered: true,
          pending: [],
          entries: [
            {
              query: "public/MarketList",
              key: "query:public/MarketList:{}",
              lifetime: { freshFor: 60000, usableFor: 60000 },
              result: { _tag: "Success", value: [product("BTC-USD")] },
            },
          ],
        })
        const split = state.indexOf(',"result"')
        response.write(
          '<main id="view"></main><script id="router-state" type="application/json">' + state.slice(0, split),
        )
        await wait(() => document.getElementById("router-state") !== null)
        assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("data-app-ready")), false)
        response.write(state.slice(split) + "</script>")
        await wait(() => document.documentElement.hasAttribute("data-app-ready"))
        const result = await page.evaluate(() => ({
          ready: document.readyState,
          pairs: Array.from(document.querySelectorAll(".pair"), (a) => a.textContent),
        }))
        assert.deepEqual(result, { ready: "loading", pairs: ["BTC-USD"] })
        assert.deepEqual(calls, [], "the client reused the initial screen without querying Coinbase")
        response.end("</body></html>")
      } finally {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
    },
  )

  it("shows a critical load failure on the originating link and retries without duplicating history", async () => {
    const { page, base, fixtures } = current()
    let failStats = true
    const calls = fixtures((url) => {
      if (failStats && url.pathname.endsWith("/stats")) return { status: 503 }
    })
    await page.goto(base + catalog)
    const pair = page.locator(`a.pair[href="${detail}"]`)
    const entries = await page.evaluate(() => navigation.entries().length)
    await click(pair)
    await page.waitForFunction(() => document.querySelector('[data-testid="link-feedback"][data-state="Failed"]'))
    assert.equal(new URL(page.url()).pathname, catalog)
    assert.equal(await page.evaluate(() => navigation.entries().length), entries)
    assert.match(await page.evaluate(() => document.querySelector('[data-state="Failed"]').textContent), /503/)
    failStats = false
    await page.evaluate((href) => document.querySelector(`a.pair[href="${href}"]`).click(), detail)
    await page.waitForFunction(() => document.querySelector('[data-testid="detail"] [data-trade-id="97"]'))
    assert.equal(new URL(page.url()).pathname, detail)
    assert.equal(await page.evaluate(() => navigation.entries().length), entries + 1)
    assert.equal(
      calls.filter((path) => path === "/products/BTC-USD").length,
      2,
      "each request for the composed detail has a fresh server Store",
    )
    assert.equal(calls.filter((path) => path.endsWith("/stats")).length, 2)
  })

  it("receives deferred BTC data while viewing ETH and reuses it on return", async () => {
    const { page, base, fixtures } = current()
    const release = Promise.withResolvers()
    const btcTrades = "/products/BTC-USD/trades"
    const ethDetail = "/public-demo/item/ETH-USD"
    const calls = fixtures(async (url) => {
      if (url.pathname === btcTrades) {
        await release.promise
        return { json: [trade(101)] }
      }
      if (url.pathname === "/products/ETH-USD/trades") return { json: [trade(202)] }
    })
    try {
      await page.goto(base + detail)
      await page.locator('[data-testid="trades"][data-state="Loading"]').waitFor()
      await click(page.locator(`.page a[href="${catalog}"]`).first())
      await click(page.locator(`a.pair[href="${ethDetail}"]`))
      await page.locator('[data-trade-id="202"]').waitFor()
      const arrived = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/public-demo/_data/trades" && r.url().includes("BTC-USD"),
      )
      release.resolve()
      await (await arrived).finished()
      assert.equal(await page.getByTestId("detail").locator("h1").textContent(), "ETH-USD")
      assert.equal(await page.locator('[data-trade-id="101"]').count(), 0)
      assert.equal(await page.locator('[data-trade-id="202"]').count(), 1)
      await click(page.locator(`.page a[href="${catalog}"]`).first())
      await click(page.locator(`a.pair[href="${detail}"]`))
      await page.locator('[data-trade-id="101"]').waitFor()
      assert.equal(calls.filter((path) => path === btcTrades).length, 1)
    } finally {
      release.resolve()
    }
  })

  it("keeps the last 12 prices, closes the socket and starts a new session", { timeout: 25000 }, async () => {
    const { page, base } = current()
    let sessions = 0
    const stopped = Promise.withResolvers()
    await page.routeWebSocket(
      (url) => url.origin === feed,
      (ws) => {
        const session = ++sessions
        if (session === 1) ws.onClose(() => stopped.resolve())
        ws.onMessage(() => {
          const count = session === 1 ? 16 : 1
          for (let index = 1; index <= count; index++)
            ws.send(
              JSON.stringify({
                ...trade(session * 100 + index),
                type: "ticker",
                product_id: "BTC-USD",
              }),
            )
        })
      },
    )
    await page.goto(base + live)
    const panel = page.getByTestId("live")
    await page.locator('[data-testid="live"][data-count="16"]').waitFor()
    assert.deepEqual(
      await panel.locator("[data-trade-id]").evaluateAll((rows) => rows.map((row) => Number(row.dataset.tradeId))),
      Array.from({ length: 12 }, (_, i) => 116 - i),
    )
    await click(panel.getByRole("button", { name: "Stop" }))
    await stopped.promise
    assert.equal(await panel.getAttribute("data-state"), "paused")
    await click(panel.getByRole("button", { name: "Reconnect" }))
    await page.locator('[data-testid="live"][data-count="1"] [data-trade-id="201"]').waitFor()
    assert.equal(await panel.locator("[data-trade-id]").count(), 1)
    assert.equal(sessions, 2)
  })
})
