import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { engines } from "../../examples/market/scripts/engines.mjs"
import { hydration, startDuringStream } from "./dom-hydration.mjs"
import { effectSite, fixture } from "./servers.mjs"

const catalog = "/public-demo/"
const detail = catalog + "item/BTC-USD"
const ready = "html[data-app-ready]"
let provider, site
before(async () => {
  provider = await fixture()
  provider.cors(false)
  site = await effectSite(provider.origin)
})
after(async () => {
  try {
    await site?.close()
  } finally {
    await provider?.close()
  }
})

test("the native refresh rejects invalid forms and is scoped to detail pages", async () => {
  const reads = provider.log.length
  for (const [path, body, status] of [
    [detail, new URLSearchParams(), 400],
    [detail, new URLSearchParams({ intent: "unknown" }), 404],
    [detail, "intent=refresh", 400], // text/plain is not a form encoding
    [catalog, new URLSearchParams({ intent: "refresh" }), 404],
    [catalog + "live/BTC-USD", new URLSearchParams({ intent: "refresh" }), 404],
    [detail + "/other", new URLSearchParams({ intent: "refresh" }), 404],
  ]) {
    const response = await fetch(site.origin + path, {
      method: "POST",
      body,
      redirect: "manual",
      headers: { origin: site.origin },
    })
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get("location"), null)
    await response.body?.cancel()
  }
  const foreign = await fetch(site.origin + detail, {
    method: "POST",
    body: new URLSearchParams({ intent: "refresh" }),
    redirect: "manual",
    headers: { origin: "https://elsewhere.example" },
  })
  assert.equal(foreign.status, 403)
  await foreign.body?.cancel()
  assert.equal(provider.log.length, reads)
})

for (const engine of engines) {
  test(engine.name(), { timeout: 60000 }, async (t) => {
    const browser = await engine.launch()
    t.after(() => browser.close())
    await t.test("refresh during streaming releases the reserved trades query", async () => {
      const page = await browser.newPage()
      const held = provider.hold("/products/BTC-USD/trades", { once: true })
      try {
        const response = await page.goto(site.origin + detail, { waitUntil: "commit" })
        assert.match(await response.headerValue("content-security-policy"), /script-src 'nonce-/)
        await startDuringStream(page)
        await page.waitForFunction(() => document.documentElement.hasAttribute("data-app-ready"), undefined, {
          polling: 20,
          timeout: 4000,
        })
        await held.entered
        assert.equal(await page.getByTestId("trades").getAttribute("data-state"), "Loading")
        const original = await page.evaluateHandle(() => document)
        // An ordinary hash change keeps the SSR reservation. A POST from that URL
        // to the canonical action can also report hashChange in WebKit.
        await page.evaluate(() => {
          location.hash = "control"
        })
        await page.waitForFunction(() => location.hash === "#control")
        assert.equal(await page.evaluate(() => window.__adeptusLate.ended), false)
        provider.price("888.99")
        provider.tradeId(98)
        const refreshed = page.waitForRequest((req) => new URL(req.url()).pathname === catalog + "_data/trades", {
          timeout: 8000,
        })
        const button = await page.getByRole("button", { name: "Refresh quote" }).boundingBox()
        assert.ok(button)
        await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
        // The server's first trade response is still held. The browser can now request the post-action value.
        await refreshed
        await page.waitForFunction(
          () => document.querySelector('[data-trade-id="98"]')?.getClientRects().length,
          undefined,
          { timeout: 8000 },
        )
        assert.equal(
          await page.evaluate(() => document.querySelector('[data-testid="detail"] dd').textContent),
          "888.99",
        )
        assert.equal(await original.evaluate((first) => first === document), true)
      } finally {
        held.release()
        provider.price("101.23")
        provider.tradeId(undefined)
        await page.close()
      }
    })
    await t.test("the SSR refresh button follows POST → 303 → GET with JavaScript disabled", async () => {
      const page = await browser.newPage({ javaScriptEnabled: false })
      const url = site.origin + detail
      try {
        await page.goto(url)
        const price = page.locator('[data-testid="detail"] dd').first()
        assert.equal(await price.innerText(), "101.23")
        provider.price("888.99")
        const [post, get] = await Promise.all([
          page.waitForResponse((res) => res.url() === url && res.request().method() === "POST"),
          page.waitForResponse(
            (res) => res.url() === url && res.request().method() === "GET" && res.request().isNavigationRequest(),
          ),
          page.getByRole("button", { name: "Refresh quote" }).click(),
        ])
        assert.equal(post.status(), 303)
        assert.equal(new URL(await post.headerValue("location"), url).href, url)
        assert.equal(get.status(), 200)
        assert.equal(page.url(), url)
        assert.equal(await price.innerText(), "888.99")
      } finally {
        provider.price("101.23")
        await page.close()
      }
    })

    await t.test("a cold click reads the composed price once at the app origin", async () => {
      const page = await browser.newPage()
      try {
        await page.goto(site.origin + catalog)
        await page.locator(ready).waitFor({ state: "attached" })
        const requests = []
        page.on("request", (r) => requests.push(new URL(r.url())))
        const offset = provider.log.length
        await page
          .locator(`a[href="${detail}"]`)
          .first()
          .evaluate((anchor) => {
            window.firstDocument = document
            anchor.click()
          })
        await page.locator('[data-trade-id="97"]').waitFor()
        assert.equal(page.url(), site.origin + detail)
        assert.equal(await page.evaluate(() => document === window.firstDocument), true)
        assert.equal(await page.locator('[data-testid="detail"] dd').first().innerText(), "101.23")
        assert.ok(requests.every((url) => url.origin !== provider.origin))
        const scripts = await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .map((entry) => entry.name)
            .filter((name) => new URL(name).pathname.endsWith(".js")),
        )
        assert.ok(scripts.length > 0)
        for (const script of scripts) {
          const code = await (await page.request.get(script)).text()
          assert.ok(!code.includes(provider.origin), "the server's upstream URL must stay out of client assets")
        }
        const queries = requests.filter(
          (url) => url.origin === site.origin && url.pathname.startsWith(catalog + "_data/"),
        )
        assert.deepEqual(queries.map((url) => url.pathname).sort(), [
          catalog + "_data/detail",
          catalog + "_data/trades",
        ])
        assert.deepEqual(
          provider.log
            .slice(offset)
            .map((row) => row.kind)
            .sort(),
          ["market", "stats", "trades"],
        )
      } finally {
        await page.close()
      }
    })

    await t.test("hydration keeps the focused SSR button and issues no new reads", async () => {
      const result = await hydration(browser, site.origin, provider)
      assert.equal(result.originalRefreshButtonStillFocused, true)
      assert.ok(result.outletDescendants.before > 0)
      assert.equal(result.outletDescendants.kept, result.outletDescendants.before)
      assert.deepEqual(result.upstreamReadsDuringHydration, [])
    })

    await t.test("retrying failed trades only reads trades", async () => {
      const page = await browser.newPage()
      provider.faults.set("trades", 503)
      try {
        await page.goto(site.origin + detail)
        await page.locator(ready).waitFor({ state: "attached" })
        const retry = page.getByRole("button", { name: "Retry trades", exact: true })
        await retry.waitFor()
        provider.faults.delete("trades")
        const offset = provider.log.length
        await retry.evaluate((button) => button.click())
        await page.waitForFunction(
          () => document.querySelector('[data-trade-id="97"]')?.getClientRects().length,
          undefined,
          { timeout: 8000 },
        )
        assert.deepEqual(
          provider.log.slice(offset).map((row) => row.kind),
          ["trades"],
        )
      } finally {
        provider.faults.delete("trades")
        await page.close()
      }
    })
  })
}
