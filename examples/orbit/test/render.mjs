// Same route, same sensor delays. Count requests on the wire and inspect the
// original response separately from the final UI. Timings are diagnostic only.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite-plus"
import { toolsAt } from "./mcp-client.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))

async function measure(browser, mode) {
  const cacheDir = await mkdtemp(join(tmpdir(), "orbit-render-"))
  const server = await createServer({
    root,
    cacheDir,
    mode,
    server: { port: 5486, open: false, watch: null },
    logLevel: "error",
  })
  const page = await browser.newPage()
  try {
    await server.listen()
    const base = server.resolvedUrls.local[0]
    const endpoint = base + "streaming?mode=normal"
    // Load server modules and optimize dependencies before the measured navigation.
    await (await fetch(endpoint)).text()
    const errors = []
    const reads = []
    page.on("pageerror", (error) => errors.push(error.message))
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname
      if (path.startsWith("/lab-api/") && !path.startsWith("/lab-api/trace/"))
        reads.push(path.slice("/lab-api/".length))
    })
    const start = performance.now()
    const elapsed = () => Math.round(performance.now() - start)
    const response = await page.goto(endpoint, { waitUntil: "commit" })
    assert.equal(response?.status(), 200)
    const headersMs = elapsed()
    const html = await response.text()
    const documentMs = elapsed()
    await page.locator('[data-packet="ready"]').nth(2).waitFor({ timeout: 15000 })
    const readyMs = elapsed()
    const patches = [...html.matchAll(/<template data-router-patch="[^"]*?r\d+-(\w+)"/g)].map((m) => m[1])
    console.log({ mode, headersMs, documentMs, readyMs, patches, reads })
    assert.deepEqual(errors, [])
    await page.locator("[data-adeptus-devtools] .launcher").first().waitFor()
    const alerts = await page.locator(".launcher .pill-bad").allTextContents()
    const tabId = await page.evaluate(() => sessionStorage.getItem("adeptus:devtools:tabId"))
    assert.ok(tabId)
    const { events } = await toolsAt(base)("get_trace", { tabId, cursor: 0, limit: 500 })
    const hydration = events.filter((event) => event._tag === "HydrationDecided")
    const late = events.filter((event) => event._tag === "LateEntrySettled")
    const omitted = late.filter((event) => event.outcome === "omitted")
    console.log({
      alerts,
      hydration: hydration.map((event) => event.reason),
      omitted: omitted.map(({ query, reason, serverMillis }) => ({ query, reason, serverMillis })),
    })
    assert.ok(events.some((event) => event._tag === "NavigationEnded" && event.outcome === "committed"))
    assert.ok(!events.some((event) => event.outcome === "failure" || event.outcome === "failed"))
    if (mode === "csr") {
      assert.deepEqual(hydration, [], "Explicit CSR skips hydration entirely")
      assert.deepEqual(alerts, [], "Intentional CSR must not report a failed hydration")
      assert.deepEqual(patches, [])
      assert.ok(!html.includes("data-packet="))
      assert.deepEqual(
        reads.toSorted((a, b) => a.localeCompare(b)),
        ["attitude", "mission", "spectrum", "thermal"],
      )
    } else {
      assert.ok(hydration.some((event) => event.adopted))
      assert.deepEqual(alerts, [], "An intentional omission is not a failed stream")
      assert.ok(!late.some((event) => event.outcome === "released"))
      assert.equal(omitted.length, 1)
      assert.equal(omitted[0].query, "orbit/spectrum")
      assert.equal(omitted[0].reason, "no-store")
      assert.ok(omitted[0].serverMillis > 0)
      assert.deepEqual(patches, ["attitude", "thermal"])
      assert.deepEqual(reads, ["spectrum"])
    }
    await page.getByRole("button", { name: mode === "csr" ? "Recargar con CSR" : "Recargar con SSR" }).waitFor()
  } finally {
    await page.close()
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
  }
}

const browser = await chromium.launch()
try {
  await measure(browser, "development")
  await measure(browser, "csr")
} finally {
  await browser.close()
}
