import assert from "node:assert/strict"
import { chromium, webkit } from "playwright"
import { parseHTML } from "../test/support/html.ts"
import { startMarketServer } from "./server.mjs"

const path = "/public-demo/item/BTC-USD?renderer=effect-ui"
const region = "#view [data-testid=trades]"
const table = region + " table.trades"
const rows = "tbody tr[data-trade-id]"

// Read the original HTTP response independently of both the demo's diagnostics
// and the live DOM, where the patch script removes its template after use.
function tradesOnTheWire(html) {
  const { document } = parseHTML(html)
  const payload = JSON.parse(document.getElementById("router-state").textContent)
  const pending = payload.pending.find((item) => item.query === "public/MarketTrades")
  assert.ok(payload.rendered && pending, "The response started while trades were pending")
  const late = [...document.querySelectorAll("script[data-router-late]")]
    .map((script) => JSON.parse(script.textContent))
    .filter((message) => message.entry.key === pending.key)
  assert.equal(late.length, 1)
  assert.equal(late[0].render, payload.render)
  assert.equal(late[0].entry.result._tag, "Success")
  const ids = late[0].entry.result.value.map((trade) => String(trade.trade_id))
  assert.ok(ids.length > 0 && new Set(ids).size === ids.length)
  const patches = document.querySelectorAll("template[data-router-patch]")
  assert.equal(patches.length, 1)
  assert.deepEqual(
    [...patches[0].content.querySelectorAll(rows)].map((row) => row.dataset.tradeId),
    ids,
  )
  return ids
}

async function mount(page) {
  await page.locator("#start-client").click()
  await page.locator('html[data-market-client="mounted"]').waitFor({ state: "attached" })
  await page.locator('#view [data-renderer="effect-ui"]').waitFor({ state: "attached" })
}

async function release(page) {
  const gate = new URL(await page.locator("#probe-form").getAttribute("action"), page.url()).href
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url() === gate && res.request().method() === "POST"),
    page.locator("#release-market").click(),
  ])
  assert.equal(response.status(), 204)
  assert.equal(response.headers()["x-market-reads"], "1")
  return gate
}

async function checkOrder(page, url, htmlFirst) {
  page.setDefaultTimeout(12_000)
  const requests = []
  const errors = []
  page.on("request", (request) => {
    if (
      ["xhr", "fetch", "eventsource"].includes(request.resourceType()) ||
      /\/unexpected-market-fetch\/|\/trades(?:[/?]|$)/.test(request.url())
    ) {
      requests.push([request.method(), request.url()])
    }
  })
  page.on("pageerror", (error) => errors.push(error.message))
  const response = await page.goto(url.href, { waitUntil: "commit" })
  assert.equal(response.status(), 200)
  await page.waitForFunction(
    () => !!document.querySelector("#router-state") && Array.isArray(window.marketActionResults),
  )
  assert.equal(await page.locator(region).getAttribute("data-router-state"), "Loading")
  assert.equal(await page.locator(table).count(), 0)
  assert.equal(await page.evaluate(() => document.readyState), "loading")
  const serverRegion = await page.locator(region).elementHandle()

  let gate
  let serverTable
  if (htmlFirst) {
    gate = await release(page)
    await page
      .locator(table + " " + rows)
      .first()
      .waitFor()
    assert.equal(await page.locator("html").getAttribute("data-market-client"), "off")
    serverTable = await page.locator(table).evaluateHandle(
      (node, selector) => ({
        table: node,
        rows: [...node.querySelectorAll(selector)],
      }),
      rows,
    )
    await mount(page)
  } else {
    await mount(page)
    assert.equal(await serverRegion.evaluate((node) => node.isConnected), false)
    assert.equal(await page.locator(table).count(), 0)
    assert.equal(await page.evaluate(() => window.marketSnapshot().resource), "Loading")
    assert.equal(await page.evaluate(() => window.marketSnapshot().store), "empty")
    gate = await release(page)
  }

  await page.waitForFunction(() => window.marketSnapshot?.().matched === true)
  await page.waitForLoadState("load")
  const ids = tradesOnTheWire(await response.text())
  assert.equal(await page.locator(table).count(), 1)
  const visible = await page
    .locator(table + " " + rows)
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.tradeId))
  const state = await page.evaluate(() => window.marketSnapshot())
  assert.equal(state.screen, "Ready")
  assert.equal(state.routeId, "/public-demo/item/:id")
  assert.equal(state.resource, "Ready")
  assert.equal(state.store, "ready")
  assert.deepEqual(state.storedIds, ids)
  assert.deepEqual(state.resourceIds.map(String), ids)
  assert.deepEqual(visible, ids)
  if (htmlFirst) {
    const compared = await serverTable.evaluate((before, selector) => {
      const after = document.querySelector(selector)
      const current = [...after.tBodies[0].rows]
      return {
        ids: before.rows.map((row) => row.dataset.tradeId),
        sameTable: before.table === after,
        sharedRows: current.filter((row) => before.rows.includes(row)).length,
        originalDetached: !before.table.isConnected && before.rows.every((row) => !row.isConnected),
      }
    }, table)
    assert.deepEqual(compared, { ids, sameTable: false, sharedRows: 0, originalDetached: true })
  } else {
    // The server still sent its HTML patch. The old loading region never acquired a table.
    assert.equal(await serverRegion.evaluate((node) => node.querySelector("table")), null)
  }
  assert.deepEqual(requests, [["POST", gate]], "The browser should only send the request to release the trades")
  assert.deepEqual(errors, [])
  assert.equal(
    await page.locator("#check-server-table").textContent(),
    htmlFirst ? "Replaced" : "Created on the client",
  )
  assert.equal(
    await page.locator("#check-server-rows").textContent(),
    htmlFirst ? `0 of ${ids.length} preserved` : "Created on the client",
  )
  assert.equal(await page.locator("#check-reads").textContent(), "1")
  assert.equal(await page.locator("#check-client-reads").textContent(), "0")

  const repeat = page.locator("#repeat-market")
  assert.equal(new URL(await repeat.getAttribute("href"), url).searchParams.get("renderer"), "effect-ui")
  await Promise.all([
    page.waitForResponse(
      (res) => res.request().isNavigationRequest() && res.url() === url.href && res.status() === 200,
    ),
    repeat.evaluate((link) => link.click()),
  ])
  await page.waitForFunction((previousGate) => {
    const form = document.querySelector("#probe-form")
    return form && form.action !== previousGate && document.documentElement.dataset.marketClient === "off"
  }, gate)
  return ids
}

export async function checkEffectUi(browser, origin) {
  for (const htmlFirst of [true, false]) {
    const page = await browser.newPage()
    try {
      const ids = await checkOrder(page, new URL(path, origin), htmlFirst)
      const result = htmlFirst ? "HTML first · table and rows replaced" : "client first · Effect UI created the table"
      console.log(browser.browserType().name(), result, "· 1 SSR read, 0 browser requests for data ·", ids.join(", "))
    } finally {
      await page.close()
    }
  }
}

if (import.meta.main) {
  const fixture = process.argv[2] ? undefined : await startMarketServer()
  const origin = process.argv[2] ?? fixture.origin
  try {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch()
      try {
        await checkEffectUi(browser, origin)
      } finally {
        await browser.close()
      }
    }
  } finally {
    await fixture?.close()
  }
}
