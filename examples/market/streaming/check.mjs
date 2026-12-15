import assert from "node:assert/strict"
import process from "node:process"
import { setTimeout as delay } from "node:timers/promises"
import { parseHTML } from "../test/support/html.ts"
import { chromium, webkit } from "playwright"
import { startMarketServer } from "./server.mjs"
import { checkLateNavigation } from "./check-late-navigation.mjs"
import { checkEffectUi } from "./check-effect-ui.mjs"

const fixture = process.argv[2] ? undefined : await startMarketServer()
const url = new URL(process.argv[2] ?? fixture.origin)
const timeout = 12_000
const query = "public/MarketTrades"
const rows = "[data-testid=trades] tr[data-trade-id]"
const releasePath = /\/release\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i

function checkShell(doc) {
  assert.equal(doc.querySelector("[data-testid=detail] h1")?.textContent.trim(), "BTC-USD")
  assert.match(doc.querySelector("[data-testid=detail] dd")?.textContent ?? "", /\d/)
  assert.ok(doc.querySelector("#market-note"))
  assert.ok(doc.querySelector('[data-testid=trades][data-state="Loading"] [role=status]'))
  assert.equal(doc.querySelectorAll(rows).length, 0)
  assert.ok(doc.querySelector("#start-client"))
  assert.equal(doc.documentElement.dataset.marketClient, "off")
  const state = JSON.parse(doc.querySelector("#router-state").textContent)
  assert.equal(state.screen, "Ready")
  assert.ok(state.entries.some((entry) => entry.query === "public/MarketDetail"))
  assert.ok(state.pending.some((entry) => entry.query === query))
  assert.ok(!state.entries.some((entry) => entry.query === query))
  return state
}

function checkLate(doc, state) {
  const entries = [...doc.querySelectorAll("script[data-router-late]")]
    .map((node) => JSON.parse(node.textContent))
    .filter((late) => late.entry.query === query)
  assert.equal(entries.length, 1)
  const [{ render, identity, entry }] = entries
  assert.equal(render, state.render)
  assert.equal(identity, state.identity)
  assert.equal(entry.key, state.pending.find((item) => item.query === query).key)
  assert.equal(entry.result._tag, "Success")
  const trades = entry.result.value
  assert.ok(trades.length > 0)
  const ids = trades.map((trade) => {
    assert.ok(Number.isSafeInteger(trade.trade_id))
    assert.ok(Number.isFinite(Number(trade.price)))
    return String(trade.trade_id)
  })
  assert.equal(new Set(ids).size, ids.length)
  const patches = doc.querySelectorAll("template[data-router-patch]")
  assert.equal(patches.length, 1, "The server must send a single HTML patch for trades")
  const patch = patches[0]
  assert.deepEqual(
    [...patch.content.querySelectorAll("tr[data-trade-id]")].map((row) => row.dataset.tradeId),
    ids,
  )
  return ids
}

async function readClientModule(origin, signal) {
  const response = await fetch(new URL("/client.js", origin), { signal })
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type"), /javascript/i)
  assert.ok((await response.arrayBuffer()).byteLength > 0)
}

async function checkWire(clientFirst) {
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeout)])
  try {
    const response = await fetch(url, { signal })
    assert.equal(response.status, 200)
    assert.match(response.headers.get("content-type"), /text\/html/i)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    // The transport can split tags across reads. Wait until the complete router state
    // and the control URL arrive, while the fixture still holds the trades.
    let first = ""
    while (
      !/<script\b[^>]*\bid=["']router-state["'][^>]*>[\s\S]*?<\/script>/i.test(first) ||
      !releasePath.test(first)
    ) {
      const { value, done } = await reader.read()
      assert.ok(!done, "The response ended before the first chunk")
      first += value
    }
    // Raw HTTP can request the client module but cannot execute it. The browser
    // cases below verify the actual Outlet and Store in both orders.
    if (clientFirst) await readClientModule(response.url, signal)
    // Drain any additional shell bytes without opening the gate. A pending
    // read after this quiet window also rules out a finished initial response.
    const noBytes = Symbol("no further bytes")
    let waiting = reader.read()
    for (;;) {
      const part = await Promise.race([waiting, delay(80, noBytes, { ref: false })])
      if (part === noBytes) break
      assert.ok(!part.done, "The server closed the document while trades were pending")
      first += part.value
      waiting = reader.read()
    }
    const shell = parseHTML(first).document
    const state = checkShell(shell)
    assert.equal(shell.querySelector("script[data-router-late], template[data-router-patch]"), null)
    assert.doesNotMatch(first, /<tr\b[^>]*\bdata-trade-id\s*=/i)
    const release = new URL(first.match(releasePath)[0], response.url)
    const released = await fetch(release, { method: "POST", signal })
    assert.equal(released.status, 204)
    assert.equal(released.headers.get("x-market-reads"), "1")
    let tail = ""
    for (let part = await waiting; !part.done; part = await reader.read()) tail += part.value
    const lateDoc = parseHTML("<!doctype html><html><body>" + tail).document
    const ids = checkLate(lateDoc, state)
    if (!clientFirst) await readClientModule(response.url, signal)
    console.log(
      "HTTP",
      clientFirst ? "module first" : "HTML first",
      "· summary visible before POST, trade rows streamed later",
      ids.join(", "),
    )
  } finally {
    abort.abort()
  }
}

const note = "Keep this selection"

// Keep the actual nodes and observe child-list mutations independently of the
// application's diagnostics. Include a table inserted as part of a larger subtree.
async function captureDom(input) {
  return input.evaluateHandle((node) => {
    const detail = document.querySelector("[data-testid=detail]")
    const slot = detail.querySelector("[data-testid=trades]")
    const trades = slot.parentElement
    const result = {
      node,
      form: node.form,
      marketForm: detail.querySelector("form.refresh"),
      detail,
      trades,
      slot,
      tables: [],
      removed: [],
    }
    const observer = new MutationObserver((records) => {
      for (const { target, addedNodes, removedNodes } of records) {
        for (const added of addedNodes) {
          if (!(added instanceof Element)) continue
          const tables = added.matches("table") ? [added] : added.querySelectorAll("table")
          for (const table of tables) {
            if (!(trades.contains(target) || table.closest("[data-testid=trades]"))) continue
            result.tables.push({ table, rows: [...table.querySelectorAll("tbody tr")] })
          }
        }
        for (const removed of removedNodes) {
          if (!(removed instanceof Element)) continue
          for (const [key, ref] of Object.entries({ detail, trades, slot, input: node, form: node.form })) {
            if (ref && removed.contains(ref)) result.removed.push(key)
          }
        }
      }
    })
    observer.observe(document, { subtree: true, childList: true })
    return result
  })
}

async function readDom(before) {
  return before.evaluate(({ node, form, marketForm, detail, trades, slot, tables, removed }) => {
    const current = document.querySelector("#market-note")
    const currentRows = [...document.querySelectorAll("[data-testid=trades] tr[data-trade-id]")]
    const first = tables[0]
    return {
      identity:
        current === node &&
        current.form === form &&
        detail.querySelector("form.refresh") === marketForm &&
        detail === document.querySelector("[data-testid=detail]") &&
        slot === detail.querySelector("[data-testid=trades]") &&
        trades === slot.parentElement,
      focused: document.activeElement === node,
      value: node.value,
      selection: [node.selectionStart, node.selectionEnd, node.selectionDirection],
      insertions: tables.length,
      removed,
      ids: currentRows.map((row) => row.dataset.tradeId),
      sameTable: first?.table === slot.querySelector("table"),
      sameRows:
        !!first && first.rows.length === currentRows.length && first.rows.every((row, i) => row === currentRows[i]),
      region: slot.dataset.state,
      parser: document.readyState,
      client: document.documentElement.dataset.marketClient,
      adopted: document.documentElement.dataset.marketAdopted,
      router: typeof window.marketSnapshot === "function" ? window.marketSnapshot() : null,
    }
  })
}

async function checkpoint(before, { table, client, open = false }) {
  const state = await readDom(before)
  assert.equal(state.identity, true, "A server-rendered node changed in the summary or form")
  assert.equal(state.focused, true)
  assert.equal(state.value, note)
  assert.deepEqual(state.selection, [2, 8, "backward"])
  assert.deepEqual(state.removed, [], "The summary, a container or the form was detached")
  assert.equal(state.insertions, table ? 1 : 0, "Actual table insertions in the region")
  assert.equal(state.region, table ? "Ready" : "Loading")
  if (open) assert.equal(state.parser, "loading", "The document must remain open at this checkpoint")
  if (table) {
    assert.ok(state.ids.length > 0 && state.sameTable && state.sameRows, "Rows must belong to the first table inserted")
  } else {
    assert.deepEqual(state.ids, [])
  }
  assert.equal(state.client, client ? "mounted" : "off")
  if (!client) {
    assert.equal(state.router, null, "The router started before the start button was pressed")
    assert.notEqual(state.adopted, "true")
  } else {
    assert.ok(state.router)
    assert.equal(state.router.source, "Outlet")
    assert.equal(state.router.routeId, "/public-demo/item/:id")
    assert.equal(state.router.screen, "Ready")
    assert.equal(state.router.resource, table ? "Ready" : "Loading")
    assert.equal(state.router.store, table ? "ready" : "empty")
    assert.deepEqual(state.router.storedIds, state.ids)
    assert.deepEqual(state.router.resourceIds.map(String), state.ids)
    if (table) {
      assert.equal(state.router.matched, true)
      assert.equal(state.adopted, "true")
    } else {
      assert.notEqual(state.adopted, "true")
    }
  }
  return state.ids
}

async function checkPage(page, order) {
  page.setDefaultTimeout(timeout)
  const dataRequests = []
  const sockets = []
  const errors = []
  page.on("request", (req) => {
    if (["xhr", "fetch", "eventsource"].includes(req.resourceType()) || /\/trades(?:[/?]|$)/i.test(req.url())) {
      dataRequests.push({ method: req.method(), url: req.url() })
    }
  })
  page.on("websocket", (ws) => sockets.push(ws.url()))
  page.on("pageerror", (error) => errors.push(error.message))
  const response = await page.goto(url.href, { waitUntil: "commit" })
  assert.equal(response.status(), 200)
  await page.locator('[data-testid=trades][data-state="Loading"] [role=status]').waitFor()
  const input = page.locator("#market-note")
  const start = page.locator("#start-client")
  const release = page.locator("#release-market")
  assert.equal(await page.locator("[data-testid=detail] h1").textContent(), "BTC-USD")
  assert.match(await page.locator("[data-testid=detail] dd").first().textContent(), /\d/)
  assert.equal(await page.locator("script[data-router-late]").count(), 0)
  const before = await captureDom(input)
  await input.fill(note)
  await input.evaluate((node) => node.setSelectionRange(2, 8, "backward"))
  await checkpoint(before, { table: false, client: false, open: true })

  const releaseAndWait = async (action) => {
    const [gate] = await Promise.all([
      page.waitForResponse((res) => res.request().method() === "POST" && releasePath.test(res.url())),
      action(),
    ])
    assert.equal(gate.status(), 204)
    assert.equal(gate.headers()["x-market-reads"], "1")
    return gate.url()
  }
  const hasTable = () => page.locator('[data-testid=trades][data-state="Ready"] tr[data-trade-id]').first().waitFor()
  let gateUrl
  let serverRows
  if (order === "client first") {
    await start.click()
    await page.locator('html[data-market-client="mounted"]').waitFor({ state: "attached" })
    await checkpoint(before, { table: false, client: true, open: true })
    gateUrl = await releaseAndWait(() => input.press("Enter"))
  } else if (order === "HTML first") {
    gateUrl = await releaseAndWait(() => release.click())
    await hasTable()
    await page.waitForLoadState("domcontentloaded")
    await checkpoint(before, { table: true, client: false })
    // Keep these particular server-inserted nodes before invoking the client's
    // event handler, independent of the MutationObserver and Router diagnostic.
    serverRows = await page.evaluateHandle(() => [...document.querySelectorAll("[data-testid=trades] tbody tr")])
    await start.click()
  } else {
    // Same event-loop task: start the asynchronous bootstrap, then release the
    // provider before awaiting any UI or network acknowledgement of bootstrap.
    gateUrl = await releaseAndWait(() =>
      page.evaluate(() => {
        document.querySelector("#start-client").click()
        document.querySelector("#release-market").click()
      }),
    )
  }

  await hasTable()
  await page.waitForLoadState("load")
  const adopted = page.locator('html[data-market-adopted="true"], html[data-market-adopted="false"]')
  await adopted.waitFor({ state: "attached" })
  assert.equal(await adopted.getAttribute("data-market-adopted"), "true")
  const ids = await checkpoint(before, { table: true, client: true })
  if (serverRows) {
    assert.equal(
      await serverRows.evaluate((nodes) => {
        const current = [...document.querySelectorAll("[data-testid=trades] tbody tr")]
        return current.length === nodes.length && current.every((row, i) => row === nodes[i])
      }),
      true,
    )
    await serverRows.dispose()
  }
  // The release response is empty. Inspect the original navigation request for
  // both the HTML table and its matching LateEntry, even when the client won.
  const html = await response.text()
  const served = parseHTML(html).document
  assert.deepEqual(checkLate(served, checkShell(served)), ids)
  assert.equal(gateUrl, new URL(html.match(releasePath)[0], response.url()).href)
  assert.deepEqual(dataRequests, [{ method: "POST", url: gateUrl }])
  assert.deepEqual(sockets, [])
  assert.deepEqual(errors, [])
  return ids
}

async function checkBrowser(name, driver) {
  const browser = await driver.launch()
  try {
    for (const order of ["client first", "HTML first", "both buttons in one task"]) {
      const page = await browser.newPage()
      const ids = await checkPage(page, order)
      console.log(name, browser.version(), order, "· 1 SSR read, 1 DOM insertion ·", ids.join(", "))
      await page.close()
    }
    await checkLateNavigation(browser, url)
    await checkEffectUi(browser, url)
  } finally {
    await browser.close()
  }
}

try {
  await Promise.all([checkWire(true), checkWire(false)])
  await Promise.all([checkBrowser("Chromium", chromium), checkBrowser("WebKit", webkit)])
} finally {
  await fixture?.close()
}
