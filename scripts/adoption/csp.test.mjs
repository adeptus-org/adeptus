import assert from "node:assert/strict"
import { test } from "node:test"
import { chromium, webkit } from "playwright"
import { effectSite, fixture } from "./servers.mjs"

test("the production CSP permits a late HTML patch followed by hydration", async (t) => {
  const provider = await fixture()
  t.after(() => provider.close())
  const site = await effectSite(provider.origin)
  t.after(() => site.close())
  const nonces = new Set()
  for (const engine of [chromium, webkit]) {
    await t.test(engine.name(), async (t) => {
      const browser = await engine.launch()
      t.after(() => browser.close())
      const page = await browser.newPage()
      page.setDefaultTimeout(10_000)
      await page.addInitScript(() => {
        window.policyViolations = []
        document.addEventListener("securitypolicyviolation", (event) => {
          window.policyViolations.push([event.effectiveDirective, event.blockedURI])
        })
      })
      const trades = provider.hold("/products/BTC-USD/trades")
      const modules = Promise.withResolvers()
      await page.route(/\.m?js(?:\?.*)?$/, async (route) => {
        await modules.promise
        await route.continue()
      })
      try {
        const response = await page.goto(site.origin + "/public-demo/item/BTC-USD", { waitUntil: "commit" })
        assert.equal(response.status(), 200)
        const policy = await response.headerValue("content-security-policy")
        const directives = new Map(
          (policy ?? "").split(";").map((directive) => {
            const [name = "", ...values] = directive.trim().split(/\s+/)
            return [name, values.join(" ")]
          }),
        )
        const nonce = directives.get("script-src")?.match(/^'nonce-([A-Za-z0-9+/]+)'$/)?.[1]
        assert.ok(nonce, "the document enforces a nonce-only script policy")
        assert.equal(directives.get("object-src"), "'none'", "the document allows no plugins")
        assert.equal(directives.get("base-uri"), "'none'", "the document allows no base URL")
        assert.ok(!nonces.has(nonce), "each response needs its own nonce")
        nonces.add(nonce)
        await page.locator('[data-testid="trades"][data-state="Loading"]').waitFor()
        trades.release()
        const row = page.locator('[data-testid="trades"] [data-trade-id]').first()
        await row.waitFor()
        const original = await row.elementHandle()
        assert.equal(await page.locator("html[data-app-ready]").count(), 0)
        modules.resolve()
        await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
        assert.ok(await original.evaluate((node) => node.isConnected))
        assert.deepEqual(await page.evaluate(() => window.policyViolations), [])
      } finally {
        modules.resolve()
        trades.release()
        await page.unrouteAll({ behavior: "wait" })
        await page.close()
      }
    })
  }
})
