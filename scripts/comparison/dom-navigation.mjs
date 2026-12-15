import assert from "node:assert/strict"
import { feed, trade } from "../../examples/market/test/support/coinbase.ts"

const catalog = "/public-demo/"
const detail = catalog + "item/BTC-USD"
const links = {
  root: "#view",
  header: ".topbar",
  footer: ".footer",
  screen: "#view > section",
  filter: "#market-filter",
  list: ".markets",
  btc: `a.pair[href="${detail}"]`,
}

async function capture(page, selectors) {
  return page.evaluateHandle(
    (selectors) => ({
      document,
      elements: Array.from(document.querySelectorAll("#view *")),
      selected: Object.fromEntries(
        Object.entries(selectors).map(([key, selector]) => [key, document.querySelector(selector)]),
      ),
    }),
    selectors,
  )
}

async function compare(page, previous, selectors) {
  try {
    return await page.evaluate(
      ({ previous, selectors }) => {
        const current = new Set(document.querySelectorAll("#view *"))
        return {
          sameDocument: previous.document === document,
          before: previous.elements.length,
          after: current.size,
          retained: previous.elements.filter((node) => current.has(node)).length,
          same: Object.fromEntries(
            Object.entries(selectors).map(([key, selector]) => {
              const next = document.querySelector(selector)
              return [key, previous.selected[key] && next ? previous.selected[key] === next : null]
            }),
          ),
        }
      },
      { previous, selectors },
    )
  } finally {
    await previous.dispose()
  }
}

// Exercise a search update, a real page change, and two successive events from
// the same socket. Keeping the original references detects identical-looking
// markup that was actually built a second time.
export async function navigation(browser, site) {
  const page = await browser.newPage({ reducedMotion: "reduce" })
  page.setDefaultTimeout(12_000)
  try {
    let socket
    await page.routeWebSocket(
      (url) => url.origin === feed,
      (connection) => {
        connection.onMessage((message) => {
          if (JSON.parse(message).type !== "subscribe") return
          socket = connection
          socket.send(JSON.stringify({ ...trade(30), type: "ticker", product_id: "BTC-USD" }))
        })
      },
    )
    await page.goto(site + catalog)
    await page.locator("html[data-app-ready]").waitFor({ state: "attached" })
    assert.equal(await page.locator(".markets li").count(), 3)
    await page.locator("#market-filter").fill("BTC")
    const allMarkets = await capture(page, links)
    await page.getByRole("button", { name: "Filter" }).click({ noWaitAfter: true })
    await page.waitForFunction(
      () => location.search === "?q=BTC" && document.querySelectorAll(".markets li").length === 1,
    )
    const filter = await compare(page, allMarkets, links)
    const keptMarket = await capture(page, links)
    await page.locator(links.btc).click({ noWaitAfter: true })
    await page.locator('[data-testid="trades"][data-state="Ready"] [data-trade-id]').first().waitFor()
    const catalogToDetail = await compare(page, keptMarket, links)
    assert.ok(catalogToDetail.sameDocument)

    await page.locator('a[href="/public-demo/live/BTC-USD"]').first().click({ noWaitAfter: true })
    await page.locator('[data-testid="live"][data-count="1"] [data-trade-id="30"]').waitFor()
    const ticker = {
      root: "#view",
      screen: '[data-testid="live"]',
      table: ".trades",
      body: ".trades tbody",
      firstTrade: '[data-trade-id="30"]',
      firstCell: '[data-trade-id="30"] td',
      button: ".live-tools button",
    }
    const oneTrade = await capture(page, ticker)
    socket.send(JSON.stringify({ ...trade(31), type: "ticker", product_id: "BTC-USD" }))
    await page.locator('[data-testid="live"][data-count="2"] [data-trade-id="31"]').waitFor()
    const secondTick = await compare(page, oneTrade, ticker)
    return { filter, catalogToDetail, secondTick }
  } finally {
    await page.close()
  }
}
