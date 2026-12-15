import assert from "node:assert/strict"

const btc = "/public-demo/item/BTC-USD"
const eth = "/public-demo/item/ETH-USD"
const region = "[data-testid=trades]"
const submit = 'form.refresh button[name="intent"]:not([hidden])'

async function begin(page, origin) {
  page.setDefaultTimeout(12_000)
  const documentResponse = await page.goto(new URL(btc, origin).href, { waitUntil: "commit" })
  await page.waitForFunction(() => Array.isArray(window.marketActionResults) && document.querySelector("#router-state"))
  assert.equal(await page.evaluate(() => document.readyState), "loading")
  return documentResponse
}

async function start(page) {
  await page.locator("#start-client").evaluate((button) => button.click())
  await page.locator('html[data-market-client="mounted"]').waitFor({ state: "attached" })
}

async function release(page) {
  const gate = await page.locator("#probe-form").getAttribute("action")
  const response = await page.request.post(new URL(gate, page.url()).href)
  assert.equal(response.status(), 204)
  assert.equal(response.headers()["x-market-reads"], "1")
}

async function focusedControl(browser, origin) {
  const page = await browser.newPage()
  try {
    await begin(page, origin)
    const button = await page.locator(submit).elementHandle()
    await button.focus()
    const stillFocused = () =>
      button.evaluate(
        (element, selector) => element === document.activeElement && element === document.querySelector(selector),
        submit,
      )
    assert.ok(await stillFocused())
    await start(page)
    assert.ok(await stillFocused(), "The Outlet must keep the focused button when mounting the market summary")
    await release(page)
    await page.locator('html[data-market-adopted="true"]').waitFor({ state: "attached" })
    assert.ok(await stillFocused(), "The button must keep focus when trades arrive")
  } finally {
    await page.close()
  }
}

async function leavePendingMarket(browser, origin) {
  const page = await browser.newPage()
  // Only the catalog and the second market need client reads. ETH stays pending
  // until after the original document finishes, exposing even a transient BTC patch.
  const ethPending = Promise.withResolvers()
  const reads = []
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    const response = await begin(page, origin)
    await page.route("**/public-demo/_data/**", async (route) => {
      const url = new URL(route.request().url())
      const name = url.pathname.split("/").at(-1)
      const { id } = JSON.parse(url.searchParams.get("args"))
      reads.push([name, id ?? null])
      if (name === "trades" && id === "ETH-USD") await ethPending.promise
      await route.continue()
    })
    await start(page)
    const initialDocument = await page.evaluateHandle(() => document)
    await page.locator('[data-testid=detail] a[data-router-link="markets"]').evaluate((link) => link.click())
    await page.locator(`a.pair[href="${eth}"]`).evaluate((link) => link.click())
    await page.waitForFunction(() => document.querySelector("[data-testid=detail] h1")?.textContent === "ETH-USD")
    assert.equal(new URL(page.url()).pathname, eth)
    assert.ok(await initialDocument.evaluate((initial) => initial === document && document.readyState === "loading"))
    assert.equal(await page.locator(region).getAttribute("data-state"), "Loading")
    const observed = await page.locator(region).evaluateHandle((element) => {
      const insertedIds = []
      const observer = new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue
            const rows = node.matches("tr[data-trade-id]") ? [node] : node.querySelectorAll("tr[data-trade-id]")
            insertedIds.push(...Array.from(rows, (row) => row.dataset.tradeId))
          }
      })
      observer.observe(element, { subtree: true, childList: true })
      return { element, insertedIds }
    })

    await release(page)
    await page.waitForLoadState("load")
    assert.match(await response.text(), /<template data-router-patch=/, "The BTC patch arrived in the same document")
    assert.equal(await page.locator(region).getAttribute("data-state"), "Loading")
    assert.equal(await page.locator(`${region} tr[data-trade-id]`).count(), 0)
    ethPending.resolve()
    await page.locator(`${region}[data-state="Ready"] tr[data-trade-id="202"]`).waitFor()
    assert.deepEqual(
      await observed.evaluate(({ element, insertedIds }) => ({
        stillMounted: element === document.querySelector("[data-testid=trades]"),
        insertedIds,
        displayedIds: Array.from(element.querySelectorAll("tr[data-trade-id]"), (row) => row.dataset.tradeId),
      })),
      { stillMounted: true, insertedIds: ["202"], displayedIds: ["202"] },
    )
    assert.deepEqual(reads, [
      ["list", null],
      ["detail", "ETH-USD"],
      ["trades", "ETH-USD"],
    ])
    assert.deepEqual(errors, [])
  } finally {
    ethPending.resolve()
    await page.close()
  }
}

export async function checkLateNavigation(browser, origin) {
  await focusedControl(browser, origin)
  await leavePendingMarket(browser, origin)
  console.log(browser.browserType().name(), "· the form kept focus and the late BTC patch left the ETH page unchanged")
}
