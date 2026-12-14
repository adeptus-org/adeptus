import assert from "node:assert/strict"
import { it } from "node:test"
import { feed, trade } from "../test/support/coinbase.ts"
import { catalog, click, detail, inBrowsers, live } from "./browser.mjs"

inBrowsers((current) => {
  it("filters the catalog in memory, preserves the original URL and loads trades after the summary", async () => {
    const { page, base, fixtures } = current()
    const critical = Promise.withResolvers()
    const secondary = Promise.withResolvers()
    const calls = fixtures(async (url) => {
      if (url.pathname.endsWith("/stats")) await critical.promise
      if (url.pathname.endsWith("/trades")) await secondary.promise
    })
    try {
      await page.goto(base + catalog)
      const list = page.getByTestId("catalog")
      await list.waitFor()
      assert.equal(await page.locator("html").getAttribute("lang"), "en")
      assert.equal(await list.getByRole("heading").innerText(), "USD markets")
      await list.getByLabel("Filter by symbol").fill("no-match")
      await click(list.getByRole("button", { name: "Filter" }))
      await page.getByTestId("empty").waitFor()
      assert.match(page.url(), /[?&]q=no-match/)
      await page.evaluate(() => void navigation.back())
      await list.locator(`a[href="${detail}"]`).first().waitFor()
      assert.deepEqual(calls, ["/products"])
      const originUrl = page.url()
      const request = page.waitForRequest(r => new URL(r.url()).pathname === "/public-demo/_data/detail")
      await click(list.locator(`a[href="${detail}"]`).first())
      await request
      assert.equal(page.url(), originUrl)
      assert.equal(await list.isVisible(), true)
      critical.resolve()
      await page.getByTestId("detail").waitFor()
      await page.locator('[data-testid=trades][data-state=Loading]').waitFor()
      secondary.resolve()
      await page.locator('[data-testid=trades][data-state=Ready] [data-trade-id="97"]').waitFor()
      const before = [...calls]
      await page.evaluate(() => void navigation.back())
      await list.waitFor()
      await page.evaluate(() => void navigation.forward())
      await page.getByTestId("detail").waitFor()
      assert.deepEqual(calls, before, "back/forward should reuse fresh values")
    } finally {
      critical.resolve()
      secondary.resolve()
    }
  })

  it("shows an HTTP error on the first screen and retries the request", async () => {
    const { page, base, fixtures } = current()
    let offline = true
    const calls = fixtures((url) => {
      if (offline && url.pathname === "/products") {
        return { status: 503, json: { message: "Service unavailable" } }
      }
    })
    await page.goto(base + catalog)
    await page.getByTestId("route-error").waitFor()
    assert.deepEqual(calls, ["/products"])
    offline = false
    await click(page.getByRole("button", { name: "Retry", exact: true }))
    await page.getByTestId("catalog").waitFor()
    assert.equal(calls.filter((path) => path === "/products").length, 2)
  })

  it("keeps the summary visible when trades fail and allows a refresh", async () => {
    const { page, base, fixtures } = current()
    let unavailable = true
    let failRefresh = false
    const release = Promise.withResolvers()
    const calls = fixtures(async (url) => {
      if (unavailable && url.pathname.endsWith("/trades")) return { status: 503 }
      if (failRefresh && url.pathname.endsWith("/stats")) {
        await release.promise
        return { status: 503 }
      }
    })
    await page.goto(base + detail)
    await page.getByTestId("detail").waitFor()
    await page.locator('[data-testid=trades][data-state=Failed]').waitFor()
    const history = await page.evaluate(() => navigation.entries().length)
    failRefresh = true
    // The router cancels a POST navigation to run its action in place. Locator
    // auto-wait can then wait for a document navigation that never commits.
    const state = (testid, tag) => page.waitForFunction(([id, expected]) =>
      document.querySelector(`[data-testid="${id}"]`)?.dataset.state === expected, [testid, tag])
    try {
      await state("action-feedback", "Idle")
      await page.getByRole("button", { name: "Refresh quote" }).click({ noWaitAfter: true })
      await state("action-feedback", "Pending")
      release.resolve()
      // The quote service's 503 is the action's declared MarketError: a refusal.
      await state("action-feedback", "Refused")
      unavailable = false
      failRefresh = false
      await page.evaluate(() => document.querySelector('[data-testid="retry-action"]').click())
      await state("action-feedback", "Succeeded")
      await state("trades", "Ready")
      assert.equal(await page.getByTestId("retry-action").isHidden(), true)
      assert.equal(await page.evaluate(() => navigation.entries().length), history)
      assert.equal(new URL(page.url()).pathname, detail)
      assert.ok(calls.filter((path) => path.endsWith("/stats")).length >= 3)
    } finally {
      release.resolve()
    }
  })

  it("filters the feed, updates the DOM, reconnects and unsubscribes on exit", { timeout: 25000 }, async () => {
    const { page, base, fixtures } = current()
    fixtures()
    const subscriptions = []
    const closed = Promise.withResolvers()
    await page.routeWebSocket((url) => url.origin === feed, (ws) => {
      ws.onClose(() => { if (subscriptions.length === 2) closed.resolve() })
      ws.onMessage((message) => {
        subscriptions.push(JSON.parse(message))
        const tick = (id, product_id) => JSON.stringify({ ...trade(id), type: "ticker", product_id })
        ws.send(JSON.stringify({ type: "subscriptions", channels: [] }))
        ws.send(tick(24, "SOL-USD"))
        ws.send(tick(25, "BTC-USD"))
        ws.send(tick(26, "BTC-USD"))
        if (subscriptions.length === 1) ws.close({ code: 1000, reason: "End of test" })
      })
    })
    await page.goto(base + live)
    await page.locator('[data-testid=live][data-state=failed]').waitFor()
    await click(page.getByRole("button", { name: "Reconnect" }))
    const active = page.locator('[data-testid=live][data-state=live][data-count="2"]')
    await active.waitFor()
    assert.equal(await active.locator('[data-trade-id="24"]').count(), 0)
    assert.equal(await active.locator('[data-trade-id="26"]').count(), 1)
    assert.equal(subscriptions.length, 2)
    assert.deepEqual(subscriptions[1].product_ids, ["BTC-USD"])
    await click(page.locator(`a[href="${detail}"]`).first())
    await page.getByTestId("detail").waitFor()
    await closed.promise
  })
})
