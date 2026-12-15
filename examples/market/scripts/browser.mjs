// Browser cases start their own local Vite. Only the live suite contacts Coinbase.
import assert from "node:assert/strict"
import { after, afterEach, before, beforeEach, describe } from "node:test"
import { startProvider } from "./fixtures.mjs"
import { engines } from "./engines.mjs"
import { createServer } from "vite"

export const catalog = "/public-demo/"
export const detail = catalog + "item/BTC-USD"
export const live = catalog + "live/BTC-USD"
export const click = (locator) => locator.evaluate((element) => element.click())

export function inBrowsers(cases, { liveProvider = false } = {}) {
  let server, provider
  before(async () => {
    if (!liveProvider) provider = await startProvider()
    server = await createServer({
      define: provider ? { "import.meta.env.VITE_MARKET_REST_ORIGIN": JSON.stringify(provider.origin) } : {},
      cacheDir: "node_modules/.vite-public-e2e",
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    })
    await server.listen()
  })
  after(async () => {
    await server?.close()
    await provider?.close()
  })

  for (const engine of engines) {
    describe(engine.name(), () => {
      let browser, page, errors
      before(async () => {
        browser = await engine.launch()
      })
      after(async () => {
        await browser?.close()
      })
      beforeEach(async () => {
        provider?.fixtures()
        page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
        page.setDefaultTimeout(15000)
        errors = []
        page.on("pageerror", (error) => errors.push(error.message))
      })
      afterEach(async () => {
        await page?.close()
        assert.deepEqual(errors, [], "uncaught exceptions in the demo")
      })
      cases(() => ({ page, fixtures: provider?.fixtures, base: server.resolvedUrls.local[0].replace(/\/$/, "") }))
    })
  }
}
