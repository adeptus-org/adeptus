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

// Only element objects are counted. #view itself is checked separately from
// its descendants, so a stable mount point cannot conceal wholesale replacement.
export async function hydration(browser, site, fixture) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  const scripts = Promise.withResolvers()
  const trades = fixture.hold("/products/BTC-USD/trades")
  try {
    await page.route(/\.[cm]?js(?:\?.*)?$/, async (route) => {
      await scripts.promise
      await route.continue()
    })
    const response = await page.goto(site + "/public-demo/item/BTC-USD", { waitUntil: "commit" })
    assert.equal(response.status(), 200)
    await page.locator('[data-testid="trades"][data-state="Loading"]').waitFor()
    await Promise.race([
      trades.entered,
      delay(7000, undefined, { ref: false }).then(() => {
        throw new Error("The SSR trades request did not start")
      }),
    ])
    const before = await page.evaluateHandle(() => {
      if (document.documentElement.hasAttribute("data-app-ready"))
        throw new Error("Client started before the SSR snapshot")
      const selectors = {
        html: "html",
        body: "body",
        siteHeader: ".topbar",
        outlet: "#view",
        detail: '[data-testid="detail"]',
        heading: "#view h1",
        price: "#view dd",
        refreshButton: "#view .refresh button",
        tradesPanel: '[data-testid="trades"]',
      }
      const nodes = {}
      for (const [name, selector] of Object.entries(selectors)) {
        nodes[name] = document.querySelector(selector)
        if (!nodes[name]) throw new Error("Missing SSR element " + selector)
      }
      nodes.refreshButton.focus()
      if (document.activeElement !== nodes.refreshButton) throw new Error("Could not focus the SSR refresh button")
      return { selectors, nodes, elements: Array.from(nodes.outlet.querySelectorAll("*")) }
    })
    const logOffset = fixture.log.length
    scripts.resolve()
    await startDuringStream(page)
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    const result = await before.evaluate(({ selectors, nodes, elements }) => {
      const after = new Set(document.querySelectorAll("#view *"))
      const kept = elements.filter((element) => after.has(element)).length
      const sameElements = Object.fromEntries(
        Object.entries(selectors).map(([name, selector]) => [name, nodes[name] === document.querySelector(selector)]),
      )
      return {
        outletDescendants: {
          before: elements.length,
          after: after.size,
          kept,
          removed: elements.length - kept,
          added: after.size - kept,
        },
        sameElements,
        originalRefreshButtonStillFocused: document.activeElement === nodes.refreshButton,
        currentRefreshButtonFocused: document.activeElement === document.querySelector(selectors.refreshButton),
        activeTagAfter: document.activeElement?.tagName ?? null,
        tradeState: document.querySelector('[data-testid="trades"]').dataset.state,
      }
    })
    assert.equal(result.tradeState, "Loading", "Snapshot must precede deferred trades")
    return { ...result, upstreamReadsDuringHydration: fixture.log.slice(logOffset).map(({ kind }) => kind) }
  } finally {
    scripts.resolve()
    trades.release()
    await page.unrouteAll({ behavior: "wait" })
    await page.close()
  }
}
