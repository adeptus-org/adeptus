// Correlate measurements from four separate observers. Neither the resource's
// advertised delay nor its rendered timing label is ground truth for DOM order.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite-plus"
import { toolsAt } from "./mcp-client.mjs"

const sensors = ["attitude", "spectrum", "thermal"]

function observePackets() {
  const states = new Map()
  window.packetLog = []
  window.streamStart = 0
  document.addEventListener(
    "click",
    () => {
      window.packetLog.length = 0
      window.streamStart = Math.round(performance.now())
    },
    { capture: true, once: true },
  )
  new MutationObserver(() => {
    if (document.documentElement?.hasAttribute("data-app-ready")) window.clientReady ??= performance.now()
    for (const card of document.querySelectorAll("#view [data-packet]")) {
      const { sensor, packet: state } = card.dataset
      if (!sensor || states.get(sensor) === state) continue
      states.set(sensor, state)
      window.packetLog.push({ sensor, state, at: Math.round(performance.now()) })
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-packet", "data-app-ready"],
  })
}

async function journal(call, tabId, cursor, network) {
  // The bridge may still be forwarding events after the DOM has changed.
  const deadline = performance.now() + 10_000
  do {
    const result = await call("get_trace", { tabId, cursor, limit: 1000 })
    assert.ok(!result.truncated)
    const { events } = result
    const reads = events.filter((e) => e._tag === "ResourceReadRecorded" && e.route === "streaming")
    const committed = events.some((e) => e._tag === "NavigationEnded" && e.outcome === "committed")
    const resolved = sensors.every((sensor) => reads.some((e) => e.resource === sensor && e.outcome === "success"))
    const received = network.every((sensor) => reads.some((e) => e.resource === sensor && e.source === "network"))
    if (committed && resolved && received) {
      assert.ok(!reads.some((e) => e.outcome === "failure"))
      return {
        cursor: result.cursor,
        adopted: events.some((e) => e._tag === "HydrationDecided" && e.adopted),
        late: events
          .filter((e) => e._tag === "LateEntrySettled")
          .map(({ query, outcome, reason, serverMillis, once }) => ({ query, outcome, reason, serverMillis, once })),
        spectrum: reads.filter((e) => e.resource === "spectrum").map(({ source, storable }) => ({ source, storable })),
      }
    }
    await sleep(100)
  } while (performance.now() < deadline)
  assert.fail("Incomplete MCP trace for tab " + tabId)
}

async function measure(browser, base, mode, holdClient = false) {
  const gate = Promise.withResolvers()
  const page = await browser.newPage()
  const call = toolsAt(base)
  const network = []
  const errors = []
  const spectrum = []
  page.on("response", (response) => {
    if (new URL(response.url()).pathname !== "/lab-api/spectrum") return
    const headers = response.headers()
    spectrum.push({
      start: response.request().timing().startTime,
      status: response.status(),
      control: headers["cache-control"],
      lifetime: headers["x-router-lifetime"],
    })
  })
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    const name = path.slice("/lab-api/".length)
    if (path.startsWith("/lab-api/") && sensors.includes(name)) network.push(name)
  })
  await page.addInitScript(observePackets)

  try {
    // A delayed client entry lets Chromium parse and apply the HTML patches
    // before the router can hydrate or start its own HTTP requests.
    if (holdClient) {
      await page.route("**/src/entry.client.ts*", async (route) => {
        await gate.promise
        await route.continue()
      })
    }
    const response = await page.goto(base + "streaming?mode=" + mode + "&run=3", { waitUntil: "commit" })
    assert.equal(response?.status(), 200)
    const html = await response.text()
    const payload = JSON.parse(html.match(/<script [^>]*id="router-state"[^>]*>(.*?)<\/script>/s)[1])
    const late = [...html.matchAll(/<script [^>]*data-router-late[^>]*>(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]))
    assert.equal(
      payload.pending.some((entry) => entry.query === "orbit/spectrum"),
      mode !== "client",
    )
    assert.equal(late.filter(({ entry }) => entry.query === "orbit/spectrum").length, mode === "client" ? 0 : 1)
    if (holdClient) {
      await page.locator('#view [data-packet="ready"]').nth(2).waitFor({ timeout: 5000 })
      assert.deepEqual(network, [])
      assert.equal(await page.locator("html[data-app-ready]").count(), 0)
      gate.resolve()
    }
    const patches = [...html.matchAll(/<template data-router-patch="[^"]*?r\d+-(\w+)"/g)].map((m) => m[1])
    assert.equal((html.match(/data-packet="loading"/g) ?? []).length, 3)
    const traceId = await page.locator("meta[name=orbit-trace]").getAttribute("content")
    assert.ok(traceId)
    const report = await fetch(base + "lab-api/trace/" + traceId)
    assert.equal(report.status, 200)
    assert.match(report.headers.get("cache-control"), /no-store/)
    const { reads } = await report.json()
    assert.deepEqual(
      reads.map((r) => r.sensor).toSorted((a, b) => a.localeCompare(b)),
      mode === "client" ? ["attitude", "thermal"] : sensors,
    )
    assert.ok(reads.every((r) => r.start <= r.end && r.outcome === "success"))
    const finished = reads.toSorted((a, b) => a.end - b.end).map((r) => r.sensor)
    await page.locator("html[data-app-ready]").waitFor()
    const tabId = await page.evaluate(() => sessionStorage.getItem("adeptus:devtools:tabId"))
    assert.ok(tabId)

    async function inspect(label, cursor, origin) {
      await page.locator('#view [data-packet="ready"]').nth(2).waitFor()
      const mcp = await journal(call, tabId, cursor, network)
      const { changes, documentEnd, start, clientReady } = await page.evaluate(() => ({
        clientReady: window.clientReady,
        changes: window.packetLog.map(({ sensor, state, at }) => ({ sensor, state, at: at - window.streamStart })),
        documentEnd: Math.round(performance.getEntriesByType("navigation")[0].responseEnd),
        start: performance.timeOrigin + window.streamStart,
      }))
      const visible = [...new Set(changes.filter((e) => e.state === "ready").map((e) => e.sensor))]
      const totals = Object.fromEntries(
        sensors.map((sensor) => [sensor, [...origin, ...network].filter((s) => s === sensor).length]),
      )
      assert.deepEqual(errors, [])
      assert.equal(visible.length, 3)
      assert.ok(!changes.some((e) => e.state === "error"))
      const arrivals = []
      for (const name of visible) {
        const count = totals[name]
        const row = page.locator(`[data-timing="${name}"][data-read-count="${count}"][data-arrival]`)
        await row.waitFor({ timeout: 5000 })
        const arrival = await row.getAttribute("data-arrival")
        assert.match(arrival, /^\d+$/)
        arrivals.push(Number(arrival))
        assert.equal((await row.getAttribute("data-patch")) !== null, !cursor && patches.includes(name))
      }
      const panel = Object.fromEntries(visible.map((sensor, i) => [sensor, arrivals[i]]))
      console.log(
        JSON.stringify({
          label,
          ssr: cursor ? [] : reads,
          documentEnd: cursor ? undefined : documentEnd,
          clientReady: cursor ? undefined : clientReady,
          patches: cursor ? [] : patches,
          network,
          spectrum: spectrum.map((r) => ({ ...r, start: Math.round(r.start - start) })),
          changes,
          totals,
          panel,
          mcp,
        }),
      )
      // Rounding may give two regions the same time but never reverse their order.
      assert.deepEqual(
        arrivals,
        arrivals.toSorted((a, b) => a - b),
      )
      await page.locator("[data-adeptus-devtools] .launcher").first().waitFor()
      assert.deepEqual(await page.locator(".launcher .pill-bad").allTextContents(), [])
      return { mcp, visible, documentEnd, start, clientReady }
    }

    const { mcp, visible, documentEnd, start, clientReady } = await inspect(
      "SSR " + mode + (holdClient ? " (late hydration)" : ""),
      0,
      finished,
    )
    assert.ok(mcp.adopted)
    const spectrumEvent = mcp.late.find((e) => e.query === "orbit/spectrum")
    assert.ok(!mcp.late.some((e) => e.outcome === "released"))
    assert.ok(Number.isFinite(clientReady))
    if (mode === "zero") {
      // max-age=0,must-revalidate reaches the page but cannot satisfy adoption.
      assert.deepEqual(patches, ["spectrum", "thermal", "attitude"])
      assert.deepEqual(network, ["spectrum"])
      assert.equal(spectrumEvent.outcome, "arrived")
      assert.ok(mcp.spectrum.some((e) => e.source === "network" && e.storable === true))
      assert.equal(spectrum[0].status, 200)
      assert.deepEqual(JSON.parse(spectrum[0].lifetime), { freshFor: 0, usableFor: 0 })
    }
    if (mode === "client" || mode === "reverse") {
      assert.equal(spectrum[0].status, 200)
      assert.match(spectrum[0].control, /no-store/)
      assert.equal(spectrum[0].lifetime, "null")
      assert.deepEqual(network, ["spectrum"])
      assert.ok(mcp.spectrum.some((e) => e.source === "network" && e.storable === false))
      assert.ok(!patches.includes("spectrum"))
      assert.ok(!html.includes("8,2 GHz"))
      assert.deepEqual(patches, ["thermal", "attitude"])
      // A running client need not wait for the much slower Attitude reading.
      if (clientReady < documentEnd) assert.ok(spectrum[0].start - start < documentEnd)
    }
    if (mode === "client") {
      assert.equal(spectrumEvent, undefined)
      assert.deepEqual(finished, ["thermal", "attitude"])
    }
    if (mode === "reverse") {
      assert.deepEqual(finished, ["spectrum", "thermal", "attitude"])
      assert.equal(late[0].entry.query, "orbit/spectrum")
      assert.deepEqual(late[0].entry.result, { _tag: "Omitted", reason: "no-store" })
      assert.equal(spectrumEvent.outcome, "omitted")
      assert.equal(spectrumEvent.reason, "no-store")
      assert.ok(spectrumEvent.serverMillis > 0)
      assert.equal(spectrumEvent.serverMillis, late[0].serverMillis)
    }
    if (mode === "once") {
      assert.match(response.headers()["cache-control"], /private/)
      assert.match(response.headers()["cache-control"], /no-store/)
      assert.deepEqual(network, [])
      assert.deepEqual(patches, ["spectrum", "thermal", "attitude"])
      assert.deepEqual(visible, patches)
      assert.equal(late[0].entry.result._tag, "Once")
      assert.equal(late[0].entry.result.value.reading, "8,2 GHz")
      assert.equal(spectrumEvent.outcome, "arrived")
      assert.equal(spectrumEvent.once, true)
      assert.ok(mcp.spectrum.some((e) => e.source === "stream" && e.storable === false))
      // Navigate away and restore the exact same key from history. The document
      // may have supplied the first screen, but it cannot satisfy this new read.
      await page.locator('nav a[href="/operaciones"]').click()
      await page.waitForURL(base + "operaciones")
      const [fresh] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === "/lab-api/spectrum", { timeout: 5000 }),
        page.goBack(),
      ])
      assert.match(fresh.headers()["cache-control"], /no-store/)
      await page.locator('[data-sensor="spectrum"][data-packet="ready"]').waitFor()
      assert.equal(await page.locator("meta[name=orbit-trace]").getAttribute("content"), traceId)
      assert.equal(network.filter((s) => s === "spectrum").length, 1)
    }
    if (mode === "cacheable" || mode === "random") {
      assert.deepEqual(network, [])
      assert.deepEqual(patches, finished)
      assert.deepEqual(visible, patches)
      assert.ok(mcp.spectrum.some((e) => e.source === "stream"))

      // Hold the document open. Change the scenario, or just its run number.
      const rerun = mode === "random"
      if (!rerun) assert.deepEqual(finished, ["spectrum", "thermal", "attitude"])
      network.length = 0
      const link = rerun ? "next-run" : "reverse"
      await page.locator(`#view [data-router-link="${link}"]`).click()
      await page.waitForURL((url) =>
        rerun ? url.searchParams.get("run") === "4" : url.searchParams.get("mode") === "reverse",
      )
      const internal = await inspect(rerun ? "SPA random next" : "SPA reverse", mcp.cursor, [])
      assert.equal(await page.locator("meta[name=orbit-trace]").getAttribute("content"), traceId)
      assert.deepEqual(
        network.toSorted((a, b) => a.localeCompare(b)),
        sensors,
      )
      if (!rerun) assert.deepEqual(internal.visible, ["spectrum", "thermal", "attitude"])
      assert.ok(!internal.mcp.adopted)
      assert.deepEqual(internal.mcp.late, [])
    }
  } finally {
    gate.resolve()
    await page.close()
  }
}

const root = fileURLToPath(new URL("../", import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), "orbit-stream-"))
let server
let browser
try {
  server = await createServer({
    root,
    cacheDir,
    server: { port: 5491, open: false, watch: null },
    logLevel: "error",
  })
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch()
  // Prime Vite without including a prior tab's journal in any measurement.
  await (await fetch(base + "operaciones")).text()
  for (const mode of ["cacheable", "reverse", "client", "once", "zero", "random"]) await measure(browser, base, mode)
  for (const mode of ["once", "zero"]) await measure(browser, base, mode, true)
} finally {
  await browser?.close()
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
