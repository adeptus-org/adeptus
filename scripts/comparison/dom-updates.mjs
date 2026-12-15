import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"

const detail = "/public-demo/item/BTC-USD"
const tradesPath = "/products/BTC-USD/trades"

function waitForTrades(gate) {
  return Promise.race([
    gate.entered,
    delay(10000, undefined, { ref: false }).then(() => {
      throw new Error("The upstream did not receive the trades request")
    }),
  ])
}

// Keep actual Node objects in the browser. An equal tag, trade ID or string can
// belong to a completely different node after a refresh.
function snapshot() {
  const root = document.querySelector("#view")
  const nodes = {
    outlet: root,
    detail: root.querySelector('[data-testid="detail"]'),
    heading: root.querySelector("h1"),
    price: root.querySelector("dd"),
    unchangedMetric: root.querySelectorAll("dd")[1],
    refreshButton: root.querySelector("form.refresh button"),
    tradesPanel: root.querySelector('[data-testid="trades"]'),
    table: root.querySelector("table.trades"),
    row97: root.querySelector('[data-trade-id="97"]'),
    unchangedCell: root.querySelector('[data-trade-id="97"] td'),
  }
  nodes.priceText = nodes.price.firstChild
  nodes.unchangedMetricText = nodes.unchangedMetric.firstChild
  nodes.unchangedCellText = nodes.unchangedCell?.firstChild ?? null
  return {
    nodes,
    elements: [...root.querySelectorAll("*")],
    price: nodes.price.textContent,
    tradeIds: [...root.querySelectorAll("[data-trade-id]")].map((row) => row.dataset.tradeId),
    rowText: nodes.row97?.textContent ?? null,
  }
}

async function compare(page, before, after) {
  return page.evaluate(
    ({ before, after }) => {
      const retained = new Set(after.elements)
      const same = before.elements.filter((node) => retained.has(node)).length
      const named = {}
      for (const [name, old] of Object.entries(before.nodes)) {
        const current = after.nodes[name]
        if (old && current) named[name] = old === current ? "same" : "replaced"
        else if (current) named[name] = "added"
        else named[name] = old ? "removed" : "absent"
      }
      return {
        elementsUnderView: { before: before.elements.length, after: after.elements.length, retained: same },
        named,
        price: [before.price, after.price],
        tradeIds: [before.tradeIds, after.tradeIds],
        rowText: [before.rowText, after.rowText],
      }
    },
    { before, after },
  )
}

// Give streamed HTML and scheduled client updates their render turn after the
// body finishes. The ready/price/row assertions verify the resulting view.
async function settled(page, expected) {
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="detail"] dd')?.textContent === expected &&
      !!document.querySelector('[data-state="Ready"] [data-trade-id="97"]') &&
      document.querySelector('[data-testid="action-feedback"]')?.dataset.state !== "Pending",
    expected,
    { polling: 20 },
  )
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

export async function updates(browser, site, fixture) {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const handles = []
  const record = async () => {
    const handle = await page.evaluateHandle(snapshot)
    handles.push(handle)
    return handle
  }
  let held
  async function refresh(before, expected) {
    const offset = fixture.log.length
    held = fixture.hold(tradesPath)
    const responsePromise = page.waitForResponse(
      (res) =>
        res.request().method() === "GET" &&
        [tradesPath, detail, "/public-demo/_data/trades"].includes(new URL(res.url()).pathname),
    )
    const [response] = await Promise.all([
      responsePromise,
      (async () => {
        // Effect can claim the native form action. Observe the GET it produces,
        // or the HTML stream that Remix reloads, directly.
        await page.evaluate(() => document.querySelector("form.refresh button").click())
        await waitForTrades(held)
        held.release()
        held = undefined
      })(),
    ])
    assert.equal(response.status(), 200)
    // Unlike an ordinary JSON GET, a consumed Remix frame can close its reader
    // with ERR_ABORTED. The refresh component unsets Pending after frame.reload.
    if (new URL(response.url()).origin === fixture.origin) await response.body()
    await settled(page, expected)
    const upstreamReads = fixture.log.slice(offset).map((req) => req.kind)
    assert.ok(upstreamReads.includes("stats"))
    assert.ok(upstreamReads.includes("trades"))
    const after = await record()
    const result = await compare(page, before, after)
    assert.deepEqual(result.tradeIds, [["97"], ["97"]])
    assert.equal(result.rowText[0], result.rowText[1])
    return { after, result: { ...result, upstreamReads } }
  }
  try {
    fixture.price("101.23")
    held = fixture.hold(tradesPath)
    const doc = await page.goto(site + detail, { waitUntil: "commit" })
    await page.waitForFunction(
      () =>
        document.documentElement.hasAttribute("data-app-ready") &&
        !!document.querySelector('[data-testid="trades"][data-state="Loading"]'),
      null,
      { polling: 20 },
    )
    await waitForTrades(held)
    const before = await record()
    held.release()
    held = undefined
    assert.equal(await doc.finished(), null)
    await settled(page, "101.23")
    const ready = await record()
    const secondaryArrived = await compare(page, before, ready)
    assert.deepEqual(secondaryArrived.tradeIds, [[], ["97"]])

    const unchanged = await refresh(ready, "101.23")
    fixture.price("888.99")
    const changed = await refresh(unchanged.after, "888.99")
    return { secondaryArrived, refreshUnchanged: unchanged.result, refreshPriceOnly: changed.result }
  } finally {
    held?.release()
    fixture.price("101.23")
    for (const handle of handles) await handle.dispose()
    await page.close()
  }
}
