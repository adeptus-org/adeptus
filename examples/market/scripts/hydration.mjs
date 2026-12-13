import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"

// WebKit can wait for EOF before running a parser-inserted module. Tests that
// hold back the trades response need the same module to run while HTML streams.
export async function startDuringStream(page) {
  if (page.context().browser().browserType().name() !== "webkit") return
  await page.waitForFunction(() => document.getElementById("router-state"), undefined, { polling: 20 })
  await page.evaluate(() => {
    const entry = document.querySelector('script[type="module"][src]')
    const start = document.createElement("script")
    start.type = "module"
    start.nonce = entry.nonce
    start.src = entry.src
    document.head.append(start)
  })
}

// Check both #view and its descendants while the server holds the trades.
export async function checkHydration(browser, site) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  const scripts = Promise.withResolvers()
  const trades = site.upstream.holdTrades()
  try {
    await page.route(/\.[cm]?js(?:\?.*)?$/, async (route) => {
      await scripts.promise
      await route.continue()
    })
    const response = await page.goto(site.origin + "/public-demo/item/BTC-USD", { waitUntil: "commit" })
    assert.equal(response.status(), 200)
    await page.locator('[data-testid="trades"][data-state="Loading"]').waitFor()
    await Promise.race([trades.entered, delay(7000, undefined, { ref: false }).then(() => {
      throw new Error("The SSR trades request did not start")
    })])
    const before = await page.evaluateHandle(() => {
      if (document.documentElement.hasAttribute("data-app-ready")) throw new Error("Client started before the SSR snapshot")
      const outlet = document.querySelector("#view")
      const button = outlet.querySelector(".refresh button")
      button.focus()
      if (document.activeElement !== button) throw new Error("Could not focus the SSR refresh button")
      return { outlet, button, children: Array.from(outlet.querySelectorAll("*")) }
    })
    const offset = site.upstream.requests.length
    scripts.resolve()
    await startDuringStream(page)
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    const result = await before.evaluate(({ outlet, button, children }) => ({
      sameOutlet: outlet === document.querySelector("#view"),
      keptChildren: children.length > 0 && children.every(child => outlet.contains(child)),
      buttonFocused: document.activeElement === button,
      trades: document.querySelector('[data-testid="trades"]').dataset.state,
    }))
    assert.deepEqual(result, { sameOutlet: true, keptChildren: true, buttonFocused: true, trades: "Loading" })
    assert.deepEqual(site.upstream.requests.slice(offset), [])
  } finally {
    scripts.resolve()
    trades.release()
    await page.unrouteAll({ behavior: "wait" })
    await page.close()
  }
}
