import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"
import { feed, trade } from "../../examples/market/test/support/coinbase.ts"

const catalog = "/public-demo/"
const detail = catalog + "item/BTC-USD"
const live = catalog + "live/BTC-USD"
const selected = {
  detail: '[data-testid="detail"] dd',
  catalog: '[data-testid="catalog"] a.pair',
  trades: '[data-testid="trades"][data-state="Ready"] [data-trade-id]',
  hydrated: "html[data-app-ready]",
}

// Install before parsing HTML. Timestamp the first visible matching DOM, including
// server markup. Exclude hidden Suspense templates. This measures DOM, not paint.
function watch(selectors) {
  window.qaStart = () => {
    window.qaMarks = {}
    window.qaSince = performance.now()
  }
  window.qaStart()
  window.qaSince = 0
  const observe = () => {
    for (const [name, selector] of Object.entries(selectors)) {
      if (name in window.qaMarks) continue
      const node = document.querySelector(selector)
      if (!node?.getClientRects().length || (name !== "hydrated" && !node.textContent.trim())) continue
      window.qaMarks[name] = performance.now() - window.qaSince
    }
  }
  new MutationObserver(observe).observe(document, { childList: true, subtree: true, attributes: true })
  document.addEventListener("DOMContentLoaded", observe)
}

async function bounded(promise, message) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), 8000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function pageFor(browser, options = {}, measure = true) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, reducedMotion: "reduce", ...options })
  page.setDefaultTimeout(15000)
  if (measure) await page.addInitScript(watch, selected)
  return page
}
async function marks(page, keys) {
  await page.waitForFunction((keys) => keys.every((k) => Number.isFinite(window.qaMarks[k])), keys)
  return page.evaluate(() => window.qaMarks)
}
const counts = (fixture, start) => fixture.log.slice(start).map((r) => r.kind)

export async function sample(browser, site, fixture) {
  // Two cold browser contexts per observation. A direct detail visit cannot warm
  // the HTTP cache for the independent catalog -> detail -> back journey.
  const first = await pageFor(browser)
  let direct
  try {
    const start = fixture.log.length
    const response = await first.goto(site + detail, { waitUntil: "commit" })
    assert.equal(response.status(), 200)
    const m = await marks(first, ["detail", "trades", "hydrated"])
    await first.waitForLoadState("load")
    const network = await first.evaluate(() => {
      const js = performance
        .getEntriesByType("resource")
        .filter((r) => /javascript/i.test(r.contentType) || /\.[cm]?js$/.test(new URL(r.name).pathname))
      return {
        ttfbMs: performance.getEntriesByType("navigation")[0].responseStart,
        scriptResponses: js.length,
        scriptDecodedBytes: js.reduce((total, r) => total + r.decodedBodySize, 0),
      }
    })
    assert.ok(m.trades >= m.detail)
    assert.match(await first.getByTestId("detail").innerText(), /BTC-USD/)
    direct = {
      ...network,
      directDetailMs: m.detail,
      directTradesMs: m.trades,
      hydratedMs: m.hydrated,
      directReads: counts(fixture, start),
    }
  } finally {
    await first.close()
  }

  const page = await pageFor(browser)
  try {
    await page.goto(site + catalog, { waitUntil: "commit" })
    await marks(page, ["catalog", "hydrated"])
    const start = fixture.log.length
    const anchor = page.locator(`a[href="${detail}"]`).first()
    await anchor.evaluate((a) => {
      window.qaStart()
      window.qaDocument = true
      a.click()
    })
    const m = await marks(page, ["detail", "trades"])
    assert.equal(await page.evaluate(() => window.qaDocument), true, "same-document navigation")
    const clickReads = counts(fixture, start)
    const backStart = fixture.log.length
    await page.evaluate(() => {
      window.qaStart()
      history.back()
    })
    const back = await marks(page, ["catalog"])
    assert.equal(new URL(page.url()).pathname.replace(/\/$/, ""), "/public-demo")
    assert.equal(await page.getByTestId("catalog").isVisible(), true)
    assert.equal(await page.evaluate(() => window.qaDocument), true, "back uses the same performance clock")
    return {
      ...direct,
      clickDetailMs: m.detail,
      clickTradesMs: m.trades,
      backCatalogMs: back.catalog,
      clickReads,
      backReads: counts(fixture, backStart),
    }
  } finally {
    await page.close()
  }
}

// Same input, route and observable checks for each adapter. HTTP status / whether
// the error commits to the destination are observations, recorded independently.
export async function contracts(browser, site, fixture, { only, observeHydration = true } = {}) {
  const results = []
  async function scenario(id, run, options) {
    if (only && only !== id) return
    const page = await pageFor(browser, options, id !== "hydration-before-resource" || observeHydration)
    try {
      const observed = await run(page)
      results.push({ id, status: id === "revisit-after-expiry" ? "observation" : "pass", observed })
    } catch (error) {
      results.push({
        id,
        status: "fail",
        error: String(error),
        url: page.url(),
        screen: (
          await page
            .locator("body")
            .innerText()
            .catch(() => "")
        ).slice(0, 350),
      })
    } finally {
      fixture.faults.clear()
      await page.close()
    }
  }
  await scenario("filter-history", async (page) => {
    await page.goto(site + catalog)
    await marks(page, ["hydrated", "catalog"])
    const start = fixture.log.length
    await page.getByLabel("Filter by symbol").fill("no-match")
    await page.getByRole("button", { name: "Filter" }).click()
    await page.getByTestId("empty").waitFor()
    assert.equal(new URL(page.url()).searchParams.get("q"), "no-match")
    await page.evaluate(() => history.back())
    await page.locator(`a[href="${detail}"]`).first().waitFor()
    return { reads: counts(fixture, start) }
  })
  await scenario("critical-failure-retry", async (page) => {
    fixture.faults.set("list", 503)
    const response = await page.goto(site + catalog)
    await page.getByTestId("route-error").waitFor()
    await page.locator(selected.hydrated).waitFor({ state: "attached" })
    fixture.faults.clear()
    await page.getByRole("button", { name: "Retry", exact: true }).click()
    await page.getByTestId("catalog").waitFor()
    return { http: response.status(), recovered: true }
  })
  await scenario("resource-failure-retry", async (page) => {
    fixture.faults.set("trades", 503)
    const response = await page.goto(site + detail)
    await page.getByTestId("detail").waitFor()
    await page.locator("[data-testid=trades][data-state=Failed]").waitFor()
    await page.locator(selected.hydrated).waitFor({ state: "attached" })
    fixture.faults.clear()
    await page.getByRole("button", { name: "Refresh quote" }).click({ noWaitAfter: true })
    // A native POST can be cancelled by the router after its action was claimed.
    // Observe the view directly: the protocol's pending navigation may outlive it.
    await page.waitForFunction(
      (selector) => !!document.querySelector(selector)?.getClientRects().length,
      selected.trades,
    )
    assert.equal(new URL(page.url()).pathname, detail)
    return { http: response.status(), recovered: true }
  })
  await scenario("hydration-before-resource", async (page) => {
    const held = fixture.hold("/products/BTC-USD/trades")
    try {
      await page.goto(site + detail, { waitUntil: "commit" })
      await bounded(held.entered, "secondary request did not start")
      // Some engines suspend renderer animation-frame polling while HTML is open.
      // Poll from the test process to observe the same document throughout.
      let mounted = false
      for (let i = 0; i < 200; i++) {
        mounted = await page.evaluate(
          () =>
            document.documentElement.hasAttribute("data-app-ready") &&
            !!document.querySelector("[data-testid=detail] dd")?.textContent,
        )
        if (mounted) break
        await delay(35)
      }
      assert.ok(mounted, "critical view should hydrate while trades are held")
      assert.equal(await page.locator("[data-testid=trades][data-state=Loading]").isVisible(), true)
      // Prove a link works before the HTTP response is allowed to finish.
      await page.evaluate(() => {
        window.qaIdentity = 1
        document.querySelector('a[href="/public-demo/"]').click()
      })
      await page.getByTestId("catalog").waitFor()
      assert.equal(await page.evaluate(() => window.qaIdentity), 1)
    } finally {
      held.release()
    }
    return { interactiveWithPendingTrades: true }
  })
  await scenario("superseded-click", async (page) => {
    const held = fixture.hold("/products/BTC-USD/stats")
    const finished = Promise.withResolvers()
    const settleFirst = (request) => {
      const url = new URL(request.url())
      const priceQuery =
        url.pathname === catalog + "_data/detail" && JSON.parse(url.searchParams.get("args"))?.id === "BTC-USD"
      if (url.pathname === detail || url.pathname === "/products/BTC-USD/stats" || priceQuery) finished.resolve()
    }
    page.on("requestfinished", settleFirst)
    page.on("requestfailed", settleFirst)
    try {
      await page.goto(site + catalog)
      await marks(page, ["catalog", "hydrated"])
      await page
        .locator(`a[href="${detail}"]`)
        .first()
        .evaluate((a) => a.click())
      await bounded(held.entered, "BTC stats did not start")
      const eth = detail.replace("BTC", "ETH")
      // Playwright's locator may await the held navigation. The originating
      // document is still interactive and can start the second navigation.
      await page.evaluate((href) => document.querySelector(`a[href="${href}"]`).click(), eth)
      await page.getByRole("heading", { name: "ETH-USD", exact: true }).waitFor()
      held.release()
      await bounded(finished.promise, "first navigation response did not end")
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      await page.locator(selected.trades).first().waitFor()
      assert.equal(new URL(page.url()).pathname, eth)
      assert.equal(await page.getByRole("heading", { name: "ETH-USD", exact: true }).isVisible(), true)
      return { winner: "ETH-USD" }
    } finally {
      held.release()
    }
  })
  await scenario("revisit-after-expiry", async (page) => {
    const priceSeen = () => page.locator("[data-testid=detail] dd").first().textContent()
    try {
      await page.goto(site + catalog)
      await marks(page, ["catalog", "hydrated"])
      await page
        .locator(`a[href="${detail}"]`)
        .first()
        .evaluate((a) => a.click())
      await page.locator(selected.trades).first().waitFor()
      const before = await priceSeen()
      await page.evaluate(() => history.back())
      await page.getByTestId("catalog").waitFor()
      fixture.price("888.99")
      // This is the origin's actual max-age. Use real browser and HTTP clocks.
      await delay(5250)
      const start = fixture.log.length
      await page.evaluate(() => history.forward())
      await page.getByTestId("detail").waitFor()
      const firstVisible = await priceSeen()
      const updated = await page
        .waitForFunction(
          () => document.querySelector("[data-testid=detail] dd")?.textContent.includes("888"),
          undefined,
          { timeout: 1800 },
        )
        .then(
          () => true,
          () => false,
        )
      return { before, firstVisible, updatedWithin1800ms: updated, reads: counts(fixture, start) }
    } finally {
      fixture.price("101.23")
    }
  })
  await scenario("invalid-address", async (page) => {
    const start = fixture.log.length
    const response = await page.goto(site + "/public-demo/item/invalid!")
    assert.equal(await page.getByTestId("detail").count(), 0)
    assert.deepEqual(counts(fixture, start), [])
    const title = await page.locator("h1").first().innerText()
    return { http: response.status(), title }
  })
  await scenario("missing-product", async (page) => {
    const start = fixture.log.length
    const response = await page.goto(site + "/public-demo/item/MISSING-USD")
    const title = await page.locator("h1").first().innerText()
    assert.equal(await page.locator(selected.detail).count(), 0)
    assert.equal(response.status(), 404)
    assert.deepEqual(counts(fixture, start), ["market"])
    return { http: response.status(), title }
  })
  await scenario("provider-without-cors", async (page) => {
    fixture.cors(false)
    try {
      await page.goto(site + catalog)
      await marks(page, ["catalog", "hydrated"])
      await page
        .locator(`a[href="${detail}"]`)
        .first()
        .evaluate((a) => a.click())
      await page.waitForFunction(() =>
        document.querySelector(
          "[data-testid=detail], [data-testid=route-error], [data-testid=link-feedback][data-state=Failed]",
        ),
      )
      const clientLinkWorked = await page.evaluate(() => !!document.querySelector("[data-testid=detail]"))
      assert.equal(clientLinkWorked, true, "a cold link from the catalog must work without provider CORS")
      const response = await page.goto(site + detail)
      assert.equal(response.status(), 200)
      await page.getByTestId("detail").waitFor()
      return { clientLinkWorked, directSsrWorked: true }
    } finally {
      fixture.cors(true)
    }
  })
  await scenario(
    "ssr-without-js",
    async (page) => {
      await page.goto(site + detail)
      const heading = page.getByRole("heading", { name: "BTC-USD", exact: true })
      assert.equal(await heading.isVisible(), true)
      const rows = await page.locator("[data-trade-id]:visible").count()
      await page.locator('a[href="/public-demo/"]').first().click()
      await page.getByTestId("catalog").waitFor()
      return { critical: true, visibleTrades: rows, documentLink: true }
    },
    { javaScriptEnabled: false },
  )
  await scenario("without-navigation-api", async (page) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, "navigation", { value: undefined, configurable: true }),
    )
    await page.goto(site + catalog)
    await page.waitForFunction(
      () =>
        document.documentElement.hasAttribute("data-app-ready") ||
        document.documentElement.dataset.appMode === "document",
    )
    assert.equal(await page.getByTestId("catalog").isVisible(), true)
    await page.evaluate(() => {
      window.qaIdentity = 1
    })
    await page.locator(`a[href="${detail}"]`).first().click()
    await page.getByTestId("detail").waitFor()
    return { sameDocument: await page.evaluate(() => window.qaIdentity === 1), detail: true }
  })
  await scenario("websocket-lifetime", async (page) => {
    let subscriptions = 0,
      closures = 0
    await page.routeWebSocket(
      (u) => u.origin === feed,
      (socket) => {
        socket.onClose(() => {
          closures++
        })
        socket.onMessage((frame) => {
          assert.deepEqual(JSON.parse(frame).product_ids, ["BTC-USD"])
          subscriptions++
          for (const [id, market] of [
            [29, "SOL-USD"],
            [30, "BTC-USD"],
            [31, "BTC-USD"],
          ]) {
            socket.send(JSON.stringify({ ...trade(id), type: "ticker", product_id: market }))
          }
        })
      },
    )
    await page.goto(site + live)
    await page.locator('[data-testid=live][data-count="2"]').waitFor()
    assert.equal(await page.locator('[data-trade-id="29"]').count(), 0)
    await page.getByRole("button", { name: "Stop" }).click()
    await page.locator("[data-testid=live][data-state=paused]").waitFor()
    await page.getByRole("button", { name: "Reconnect" }).click()
    await page.locator('[data-testid=live][data-count="2"]').waitFor()
    await page.locator(`a[href="${detail}"]`).first().click({ noWaitAfter: true })
    await page.getByTestId("detail").waitFor()
    assert.equal(subscriptions, 2)
    assert.equal(closures, 2)
    return { subscriptions, closures }
  })
  return results
}
