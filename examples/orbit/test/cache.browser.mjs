// Exercise native HTTP caching without request interception. Playwright routing
// would turn off Chromium's own HTTP cache and invalidate this experiment.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { setTimeout as sleep } from "node:timers/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { createServer } from "vite-plus"
import { toolsAt } from "./mcp-client.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const cacheDir = await mkdtemp(join(tmpdir(), "orbit-cache-"))

async function exercise(engine, address) {
  // Ephemeral WebKit contexts can disable the HTTP cache entirely. Each
  // engine gets a new, isolated on-disk profile removed with the Vite cache.
  const browser = await engine.launchPersistentContext(join(cacheDir, engine.name()), {
    viewport: { width: 1360, height: 910 },
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    page.setDefaultTimeout(9000)
    // WebKit can evict the document from its inspector cache while loading modules.
    // Read the raw SSR response separately and leave the browser's HTTP cache untouched.
    const url = new URL("/cache", address).href
    const ssr = await page.request.get(url, { headers: { accept: "text/html" }, timeout: 35000 })
    assert.equal(ssr.status(), 200)
    assert.match(await ssr.text(), /data-cache-run="twice"/)
    const navigation = await page.goto(url, { timeout: 35000 })
    assert.equal(navigation.status(), 200)
    await page.locator("html[data-app-ready]").waitFor()
    const call = toolsAt(address)
    const tabId = await page.evaluate(() => sessionStorage.getItem("adeptus:devtools:tabId"))
    assert.ok(tabId)
    const lab = page.locator(".cache-lab")
    const latest = lab.locator(".cache-trace tbody tr").first()
    const value = (name) => latest.locator(`[data-cache-value="${name}"]`).textContent()
    const settled = () => page.locator('.cache-lab[aria-busy="false"]').waitFor()
    const click = async (attr, id) => {
      await lab.locator(`[data-${attr}="${id}"]`).click()
      await settled()
    }
    const policy = (id) => click("policy", id)
    const select = async (name, option) => {
      await lab.getByRole("combobox", { name }).click()
      await page.getByRole("option", { name: option, exact: true }).click()
    }
    const action = (id) => click("cache-action", id)
    let total = 0
    const query = async (mode = "once") => {
      total += mode === "twice" ? 2 : 1
      await click("cache-run", mode)
      await latest.getByRole("button", { name: "Details for read " + total, exact: true }).waitFor()
      assert.equal(await lab.getByRole("alert").count(), 0)
    }
    const verify = async (cacheLayer, expected) => {
      const representation = expected.at(-1)[2]
      assert.equal(
        await lab.locator("[data-cache-representation]").getAttribute("data-cache-representation"),
        representation,
      )
      // The journal arrives over Vite asynchronously. Match this tab and
      // count only observations, not the control reads or an earlier run.
      for (let attempt = 0; attempt < 50; attempt++) {
        const { events, spans: allSpans } = await call("get_trace", { tabId, cursor: 0, limit: 500 })
        const reads = events.filter((e) => e._tag === "HttpReadRecorded")
        if (reads.length < total) {
          await sleep(100)
          continue
        }
        assert.equal(reads.length, total)
        const samples = reads.slice(-expected.length)
        assert.deepEqual(
          samples.map((e) => [e.fetchStatus, e.originStatus, e.representation]),
          expected,
        )
        for (const sample of samples) {
          assert.equal(sample.route, "cache")
          assert.equal(sample.cacheLayer, cacheLayer)
          assert.deepEqual(
            Object.keys(sample).filter(
              (key) =>
                ![
                  "_tag",
                  "at",
                  "seq",
                  "origin",
                  "route",
                  "cacheLayer",
                  "fetchStatus",
                  "originStatus",
                  "representation",
                ].includes(key),
            ),
            [],
          )
        }
        const spans = allSpans.filter((span) => span.events.some((index) => events[index]._tag === "HttpReadRecorded"))
        assert.equal(spans.length, total)
        assert.equal(spans.at(-1).label, "Fetch 200")
        return
      }
      assert.fail(`Expected ${total} HTTP observations via MCP for ${tabId}`)
    }
    const outcome = () => latest.locator(".probe-outcome").textContent()
    await query("twice")
    const validation = await value("origin")
    assert.equal(await value("response"), "200")
    assert.equal(validation, "304")
    await verify("browser", [
      [200, 200, "new"],
      [200, 304, "reused"],
    ])
    await policy("public")
    await query("twice")
    assert.equal(await value("origin"), "—")
    await verify("browser", [
      [200, 200, "new"],
      [200, null, "reused"],
    ])
    await action("publish")
    await query()
    assert.equal(await value("version"), "v1")
    await select("Request mode", "reload")
    await query()
    assert.equal(await value("version"), "v2")
    await select("Request mode", "default")
    await policy("vary")
    await query()
    await lab.getByRole("button", { name: "ES", exact: true }).click()
    await query()
    await lab.getByText(/Estación norte/).waitFor()
    await lab.getByRole("button", { name: "EN", exact: true }).click()
    await query()
    await lab.getByText(/North station/).waitFor()
    await policy("no-store")
    await query("twice")
    assert.equal(await value("origin"), "200")
    await verify("browser", [
      [200, 200, "new"],
      [200, 200, "new"],
    ])
    await click("target", "proxy")
    await policy("no-cache")
    await query("twice")
    assert.equal(await outcome(), "REVALIDATED")
    assert.equal(await value("origin"), "304")
    await verify("proxy", [[200, 304, "reused"]])
    await policy("private")
    await query("twice")
    assert.equal(await outcome(), "BYPASS")
    await policy("s-maxage")
    await query("twice")
    assert.equal(await outcome(), "HIT")
    await verify("proxy", [[200, null, "reused"]])
    await select("Request mode", "min-fresh=30")
    await policy("public")
    await query("twice")
    assert.equal(await outcome(), "REVALIDATED")
    await select("Request mode", "default")
    await policy("vary")
    await query()
    await lab.getByRole("button", { name: "ES", exact: true }).click()
    await query()
    assert.equal(await outcome(), "MISS")
    await lab.getByText(/Estación norte/).waitFor()
    await lab.getByRole("button", { name: "EN", exact: true }).click()
    await query()
    assert.equal(await outcome(), "HIT")
    await policy("stale-if-error")
    await query()
    await action("fail")
    // The actual Cache-Control lifetime is one second.
    await new Promise((resolve) => setTimeout(resolve, 1150))
    await query()
    assert.equal(await value("origin"), "503")
    assert.equal(await value("response"), "200")
    assert.equal(await outcome(), "STALE-IF-ERROR")
    await verify("proxy", [[200, 503, "reused"]])
    await action("recover")
    await page.setViewportSize({ width: 375, height: 812 })
    await select("Response policy", "No-cache")
    await query("twice")
    assert.equal(await outcome(), "REVALIDATED")
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await action("reset")
    assert.equal(await latest.count(), 0)
    assert.deepEqual(errors, [])
    console.log(engine.name(), "HTTP cache, MCP, origin 304, shared proxy and stale-if-error passed")
  } finally {
    await browser.close()
  }
}

let server
try {
  server = await createServer({ root, cacheDir, server: { port: 5488, open: false, watch: null }, logLevel: "error" })
  await server.listen()
  for (const engine of [chromium, webkit]) await exercise(engine, server.resolvedUrls.local[0])
} finally {
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
