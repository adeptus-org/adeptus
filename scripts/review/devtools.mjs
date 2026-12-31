// Exercise the packaged browser, inspector and Vite bridge together. This
// process owns its server, cache and tabs. No commands go to a developer's app.
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { createLogger, createServer } from "vite-plus"
import { checkReplay } from "./replay.mjs"

const cacheDir = await mkdtemp(join(tmpdir(), "router-devtools-"))
const request = globalThis.fetch
const issues = []
const root = fileURLToPath(new URL("../../examples/weather", import.meta.url))
const engine = process.env.ENGINE === "webkit" ? webkit : chromium

// Use the example's built-in demo data for deterministic runs. The per-city
// endpoints, query cache, streamed server payload and client transport stay real.
if (!process.env.WEATHER_LIVE) {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (!url.hostname.endsWith(".open-meteo.com")) return request(input, init)
    if (url.hostname.startsWith("air-quality-api.") || url.searchParams.has("daily")) await delay(180)
    return new Response(null, { status: 503 })
  }
}

async function until(read, check) {
  const end = Date.now() + 6500
  let result
  do {
    result = await read()
    if (check(result)) return result
    await delay(45)
  } while (Date.now() < end)
  assert.fail("Missing expected state " + JSON.stringify(result)?.slice(0, 420))
}

// Exercise the SDK's document-level hit testing with an actual pointer.
// Dispatching a synthetic event on the separator misses shadow retargeting.
async function resizeInspector(popup) {
  const handle = popup.getByRole("separator", { name: "Resize inspector" })
  const width = () => popup.locator(".detail-col").evaluate((el) => el.getBoundingClientRect().width)
  const current = () => handle.getAttribute("aria-valuenow").then(Number)
  await popup.bringToFront()
  await handle.waitFor()
  const initial = await until(current, (n) => n > 0)
  const before = await width()
  const { x, y, width: w, height: h } = await handle.boundingBox()
  const start = x + w / 2
  const middle = y + h / 2
  await popup.mouse.move(start, middle)
  await popup.mouse.down()
  await popup.mouse.move(start - 120, middle, { steps: 6 })
  await until(width, (n) => n > before + 100)
  await popup.mouse.up()
  const dragged = await current()
  assert.ok(dragged < initial)
  await handle.press("ArrowRight")
  await until(current, (n) => n === dragged + 1)
  await handle.press("ArrowLeft")
  await until(current, (n) => n === dragged)
  await popup.getByRole("tab", { name: "Cache", exact: true }).click()
  await popup.getByRole("tab", { name: "Timeline", exact: true }).click()
  await until(current, (n) => n === dragged)
  assert.ok(Math.abs((await width()) - before - 120) < 2)
}

let server
let browser
try {
  const nativeWebMcp = process.env.WEBMCP === "1"
  if (nativeWebMcp) process.env.VITE_ROUTER_WEBMCP = "true"
  process.env.ROUTER_DEVTOOLS_TOKEN = crypto.randomUUID()
  const customLogger = createLogger("error")
  const terminal = []
  customLogger.warn = (message) => terminal.push(message)
  // Vite forwards the page's warnings by itself when an agent runs this script.
  server = await createServer({
    root,
    cacheDir,
    server: { open: false, port: 5274, forwardConsole: false },
    customLogger,
  })
  await server.listen()
  const address = server.resolvedUrls.local[0]
  // A Streamable HTTP MCP session: initialize once, then call tools within it.
  let mcpSession
  let id = 0
  const mcp = async (message) => {
    const response = await request(new URL("/__adeptus/mcp", address), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(mcpSession !== undefined && { "mcp-session-id": mcpSession, "mcp-protocol-version": "2025-11-25" }),
      },
      body: JSON.stringify(message),
    })
    mcpSession ??= response.headers.get("mcp-session-id") ?? undefined
    const text = await response.text()
    if (text === "") return undefined
    if (!response.headers.get("content-type")?.includes("text/event-stream")) return JSON.parse(text)
    return JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data: "))
        .slice(6),
    )
  }
  await mcp({
    jsonrpc: "2.0",
    id: ++id,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "qa-devtools", version: "1" } },
  })
  await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })
  const rpc = async (name, args = {}, expectError = false) => {
    const { result, error } = await mcp({
      jsonrpc: "2.0",
      id: ++id,
      method: "tools/call",
      params: { name, arguments: args },
    })
    assert.ok(!error, JSON.stringify(error))
    assert.equal(Boolean(result.isError), expectError, result.content[0].text.slice(0, 220))
    // A refused call says why in plain text.
    return expectError || name === "export_vitest" ? result.content[0].text : JSON.parse(result.content[0].text)
  }
  browser = await engine.launch(
    nativeWebMcp ? { channel: "chrome", args: ["--enable-experimental-web-platform-features"] } : {},
  )
  const context = await browser.newContext({ viewport: { width: 1410, height: 930 } })
  const open = async (path, requests = []) => {
    const p = await context.newPage()
    p.setDefaultTimeout(6000)
    p.on("pageerror", (e) => issues.push(e.message))
    p.on("request", (r) => {
      const path = new URL(r.url()).pathname
      if (path.startsWith("/_data/")) requests.push(path)
    })
    p.on("console", (m) => {
      if (m.type() === "error" || m.text().includes("[ui-sdk]")) issues.push(m.text())
    })
    const response = await p.goto(new URL(path, address).href, { timeout: 35000 })
    assert.equal(response.status(), 200)
    await p.waitForSelector("html[data-app-ready]")
    return p
  }
  const replay = await open("/city/zurich")
  await replay.locator("#view .air-grid").waitFor({ state: "attached" })
  await rpc("set_chaos_rule", { match: "weather-city", delayMillis: 1200 })
  await until(
    () => rpc("get_snapshot"),
    (x) => x.snapshot?.rules.length === 1,
  )
  assert.equal((await rpc("navigate", { href: "/city/madrid" })).screen, "Ready")
  await replay.locator("#view .air-grid").waitFor({ state: "attached" })
  await rpc("clear_chaos_rules")
  const recording = await rpc("get_recording")
  const hits = recording.events.filter((event) => event._tag === "CacheHit" && event.origin !== "server")
  assert.deepEqual(hits.map((event) => event.seed?.query).sort(), ["weather/cities", "weather/city", undefined])
  assert.equal(hits.at(-1).data, undefined, "Subsequent cache hits must not copy the payload again")
  const source = await rpc("export_vitest")
  // The app styles its links, and nothing else says that a page loads: a navigation from
  // code shows nothing. The page is told, and so are the MCP and the terminal.
  const silent = async () =>
    (await rpc("get_console")).entries.filter(({ message }) => message.includes("nothing on screen shows it"))
  const told = await until(silent, (entries) => entries.length > 0)
  assert.equal(told.length, 1)
  assert.match(told[0].message, /opening \/city\/madrid is taking a while/)
  assert.equal(terminal.filter((message) => message.includes("/city/madrid")).length, 1)
  await rpc("navigate", { href: "/" })
  await rpc("set_chaos_rule", { match: "weather-city", delayMillis: 600 })
  // The check leaves the page's own transitions running.
  await replay.evaluate(() => {
    const box = document.createElement("div")
    box.id = "moving"
    box.style.cssText = "position:fixed;top:0;width:20px;height:20px;background:red;transition:opacity 5s linear"
    box.addEventListener("transitioncancel", () => (box.dataset.canceled = ""))
    document.body.append(box)
    box.getBoundingClientRect()
    box.style.opacity = "0.2"
  })
  const openCity = async (city) => {
    await replay.locator(`.city-card[href^="/city/${city}"]`).first().click()
    await replay.waitForURL(`**/city/${city}*`)
  }
  await openCity("tokyo")
  assert.equal((await silent()).length, 1, "A link that its mark styles shows its load")
  assert.equal(await replay.locator("#moving[data-canceled]").count(), 0, "The check canceled a transition")
  await replay.evaluate(() => document.querySelector("#moving").remove())
  // The mark may be styled elsewhere on the page only, also by a rule it stops.
  const line = 'body::before{content:"";position:fixed;inset:0 0 auto;height:3px;background:red}'
  for (const [city, rule] of [
    ["sydney", 'body::before{top:-9px}body:has(a[data-navigation="pending"])::before{top:0}'],
    ["bogota", 'body:not(:has(a[data-navigation="pending"]))::before{display:none}'],
  ]) {
    await rpc("navigate", { href: "/" })
    await replay.evaluate((css) => {
      for (const sheet of document.styleSheets)
        for (const rule of [...sheet.cssRules].reverse())
          if (rule.selectorText?.includes("data-navigation")) sheet.deleteRule([...sheet.cssRules].indexOf(rule))
      const bar = document.createElement("style")
      bar.id = "bar"
      bar.textContent = css
      document.querySelector("#bar")?.remove()
      document.head.append(bar)
    }, line + rule)
    await openCity(city)
    assert.equal((await silent()).length, 1, `A line drawn from the mark shows the load of ${city}`)
  }
  await rpc("navigate", { href: "/" })
  await replay.evaluate(() => document.querySelector("#bar").remove())
  await openCity("reykjavik")
  assert.equal((await until(silent, (entries) => entries.length > 1)).length, 2, "Without the line, nothing does")
  await rpc("clear_chaos_rules")
  await replay.close()
  await checkReplay(root, source)
  const data = []
  const p = await open("/city/zurich", data)
  const dt = p.locator("[data-adeptus-devtools]")
  assert.equal(await dt.count(), 1)
  if (nativeWebMcp) {
    const names = await p.evaluate(async () => {
      const tools = await document.modelContext.getTools()
      const execute = async (name, args) => {
        const result = await document.modelContext.executeTool(
          tools.find((tool) => tool.name === name),
          args,
        )
        return typeof result === "string" ? JSON.parse(result) : result
      }
      const trace = await execute("get_trace", {})
      const target = trace.events.find((e) => e.operationId)
      const chain = await execute("get_chain", { operationId: target.operationId, origin: target.origin ?? "client" })
      if (!chain.events.length) throw new Error("Missing WebMCP chain")
      return tools.map((tool) => tool.name).sort()
    })
    assert.deepEqual(names, ["get_bottleneck", "get_chain", "get_hydration_report", "get_trace"])
    console.log("Native WebMCP registered the four read-only tools and returned a linked trace")
  }
  const legacy = await p.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((e) => e.name.includes("/@adeptus/core/dist/devtools/"))
      .map((e) => e.name),
  )
  assert.deepEqual(legacy, [], "Core must not load a second panel")
  const click = (selector) => dt.locator(selector).first().click()
  const trace = async (args = {}) => await rpc("get_trace", args)
  const draws = (events) => events.filter((e) => e.phase === "dom-patch")
  const { hydration } = await until(
    () => rpc("get_hydration_report"),
    ({ hydration }) => {
      const adopted = hydration.find((e) => e.adopted)
      return adopted && hydration.filter((e) => e.outcome === "arrived").length === adopted.pending
    },
  )
  await p.locator("#view .air-grid").waitFor({ state: "attached" })
  const adoption = hydration.find((e) => e.adopted)
  // Two route queries (cities, city) and two resources (air, extended).
  assert.equal(adoption.entries + adoption.pending, 4)
  // The same history entry still holds the previous document's resources.
  // A newly streamed answer should satisfy that read without a second GET.
  await p.reload({ timeout: 35000 })
  await p.waitForSelector("html[data-app-ready]")
  await p.locator("#view .air-grid").waitFor({ state: "attached" })
  const reads = (events) => events.filter((e) => e._tag === "ResourceReadRecorded")
  const producers = (events) =>
    reads(events)
      .filter((e) => e.source === "network")
      .map((e) => e.resource)
      .sort()
  const reloaded = await until(
    () => trace(),
    ({ events }) =>
      events.some((e) => e._tag === "NavigationStarted" && e.kind === "reload") &&
      draws(events).some((e) => e.plan === "adopt") &&
      ["extended", "air"].every((name) => reads(events).some((e) => e.resource === name && e.source !== "history")),
  )
  const { tabId, cursor, events } = reloaded
  const phases = events.filter((e) => e._tag === "RouterPhaseRecorded")
  for (const phase of [
    "ssr-seed",
    "first-screen-check",
    "resources-start",
    "views-queue",
    "views-prepare",
    "screen-prepare",
    "screen-publish",
    "screen-sync",
    "session-queue",
    "session-sync",
    "inspector-attach",
    "hydration-check",
  ]) {
    assert.ok(
      phases.some((e) => e.phase === phase && e.fiberId != null && e.spanId && e.traceId),
      phase,
    )
  }
  assert.ok(reloaded.gaps.every((gap) => gap.durationMs > 0 && gap.startMs >= 0))
  const commit = events.findIndex((e) => e._tag === "NavigationEnded" && e.outcome === "committed")
  const decision = events.findIndex((e) => e._tag === "HydrationDecided" && e.adopted)
  assert.ok(commit >= 0 && commit < decision && decision < events.findIndex((e) => e.plan === "adopt"))
  assert.deepEqual(producers(events), [])
  assert.deepEqual(data, [])
  if (!process.env.WEATHER_LIVE) {
    assert.deepEqual(
      reads(events)
        .filter((e) => e.source === "stream")
        .map((e) => e.resource)
        .sort(),
      ["air", "extended"],
    )
    assert.deepEqual(
      reads(events)
        .filter((e) => e.source === "history")
        .map((e) => e.resource)
        .sort(),
      ["air", "extended"],
    )
  }
  console.log(
    "SSR reload",
    draws(events).map((e) => e.plan),
    "resource producers",
    producers(events),
  )
  assert.ok(tabId)
  await p.locator('#view .ui-tab:has-text("7 days")').click()
  await p.waitForURL("**/city/zurich?tab=daily")
  const changed = await until(
    () => trace({ cursor }),
    (x) => x.events.some((e) => e._tag === "NavigationEnded"),
  )
  assert.equal(draws(changed.events).filter((e) => e.patches > 0).length, 1)
  assert.deepEqual(data, [])
  console.log(
    "SSR and cached search change",
    adoption.entries,
    adoption.pending,
    draws(changed.events).map((e) => e.plan),
  )

  // A captured pointer sends a click after the drop. It must not open the drawer.
  const launcher = dt.locator(".launcher")
  const rect = await launcher.boundingBox()
  await p.mouse.move(rect.x + 16, rect.y + 16)
  await p.mouse.down()
  await p.mouse.move(32, rect.y + 16, { steps: 6 })
  await p.mouse.up()
  await dt.locator('.launcher[data-corner="bottom-left"]').waitFor()
  await launcher.press("ArrowRight")
  await dt.locator('.launcher[data-corner="bottom-right"]').waitFor()
  await click(".launcher")
  await dt.getByText("Wait for view fiber", { exact: true }).first().waitFor({ state: "attached" })
  const firstStep = '[title="First step"]'
  const past = p.locator("[data-adeptus-past]")
  for (let i = 0; i < 3; i++) {
    await click(firstStep)
    await past.locator('.tabs-shell[data-active-tab="hourly"]').waitFor()
    assert.equal(await past.locator("[id]").count(), 0)
    await click('button:has-text("Back to live")')
    await past.waitFor({ state: "detached" })
    assert.equal(await p.locator("#view .tabs-shell").getAttribute("data-active-tab"), "daily")
  }
  assert.equal(draws((await trace({ cursor: changed.cursor })).events).length, 0)
  const filter = dt.locator('input[placeholder*="Filter"]')
  await filter.fill("weather")
  await filter.press("Alt+ArrowLeft")
  await filter.fill("")
  assert.equal(await past.count(), 0)
  console.log("History and filter isolated")

  const trigger = dt.locator('[title^="Command palette"]')
  await trigger.focus()
  await trigger.click()
  const input = dt.locator(".palette-input")
  await input.waitFor()
  const focused = (el) => el.evaluate((n) => n.getRootNode().activeElement === n)
  await until(() => focused(input), Boolean)
  const box = await dt.locator(".palette-panel").boundingBox()
  assert.ok(Math.abs(box.x + box.width / 2 - 705) < 5, JSON.stringify(box))
  const selected = () => input.getAttribute("aria-activedescendant")
  const first = await selected()
  await input.press("ArrowDown")
  await until(selected, (id) => id && id !== first)
  await input.press("Escape")
  await input.waitFor({ state: "hidden" })
  await until(() => focused(trigger), Boolean)
  console.log("Command keyboard, selection and focus restored")

  await click('.tab:has-text("Lab")')
  const fixture = { match: "weather-city", delayMillis: 200 }
  const rule = await rpc("set_chaos_rule", fixture)
  assert.equal(rule.status, "dispatched")
  await dt.getByText("Chaos rules (1)", { exact: true }).waitFor()
  const before = await trace()
  const other = await open("/city/bogota")
  await until(
    () => rpc("list_tabs"),
    (x) => x.tabs.length === 2,
  )
  await rpc("navigate", { href: "/city/madrid" }, true)
  // Stagger the two client responses to exercise one early delivery per region.
  await p.route("**/_data/**", async (route) => {
    const response = await route.fetch()
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("extended")) await delay(150)
    if (path.endsWith("air")) await delay(300)
    await route.fulfill({ response })
  })
  // navigate waits for the navigation it starts and says how it ended.
  assert.equal((await rpc("navigate", { tabId, href: "/city/madrid" })).outcome, "committed")
  await p.waitForURL("**/city/madrid")
  await p.locator("#view .air-grid").waitFor({ state: "attached" })
  const page = await until(
    () => trace({ tabId, cursor: before.cursor }),
    (x) => draws(x.events).filter((e) => e.plan === "update").length >= 2,
  )
  assert.equal(new URL(other.url()).pathname, "/city/bogota")
  const passes = draws(page.events)
  assert.deepEqual(producers(page.events), ["air", "extended"])
  for (const name of ["air", "extended"]) {
    assert.ok(
      passes.some((e) => e.cause?.includes(`resource ${name}:`)),
      name,
    )
  }
  assert.ok(passes.every((e) => e.listenerChanges >= 0 && e.refChanges >= 0))
  assert.deepEqual(data.sort(), ["/_data/air", "/_data/city", "/_data/extended"])
  assert.equal(passes.filter((e) => e.plan === "update").length, 2)
  assert.ok(passes.filter((e) => e.plan === "update").every((e) => e.patches > 0 && e.mutations > 0))
  const loaded = page.events.find((e) => e._tag === "LoaderEnded" && e.route === "weather-city")
  assert.ok(loaded?.simulatedMillis >= 190, JSON.stringify([loaded?.simulatedMillis, loaded?.millis]))
  assert.deepEqual(loaded.simulatedWaits, [{ ruleId: rule.ruleId, kind: "delay", millis: loaded.simulatedMillis }])
  const critical = await rpc("get_bottleneck", { tabId })
  assert.equal(critical.href, "/city/madrid")
  const start = page.events.find((e) => e._tag === "NavigationStarted")
  const end = page.events.find((e) => e._tag === "NavigationEnded")
  assert.equal(critical.totalMs, end.at - start.at)
  await click('button:has-text("Clear all")')
  await until(
    () => rpc("get_snapshot", { tabId }),
    (x) => x.snapshot?.rules.length === 0,
  )
  await click('[title="Pick element on page"]')
  await p.locator("#view h1.hero-city").click()
  await dt.locator(".xray-card .anc-row.on").filter({ hasText: "AtmosphericStage" }).waitFor()
  assert.equal(await dt.locator(".xray-card .el-sel").textContent(), "h1.hero-city")
  await other.close()
  await until(
    () => rpc("list_tabs"),
    (x) => x.tabs.length === 1,
  )
  const opening = p.waitForEvent("popup")
  await click('[title="Pop out to separate window"]')
  const popup = await opening
  popup.on("pageerror", (error) => issues.push(error.message))
  await popup.locator(".rec-pill").first().waitFor({ timeout: 15000 })
  const addressField = popup.getByLabel("Application URL")
  assert.ok((await addressField.boundingBox()).width >= 100, "Pop-out controls crowded out the URL field")
  await p.reload({ timeout: 35000 })
  await p.waitForSelector("html[data-app-ready]")
  await p.locator("#view .air-grid").waitFor({ state: "attached" })
  const fresh = await until(
    () => trace(),
    (x) =>
      x.events.some((e) => e._tag === "NavigationStarted" && e.kind === "reload") &&
      x.events.filter((e) => e._tag === "NavigationStarted").length === 1 &&
      draws(x.events).some((e) => e.plan === "adopt"),
  )
  await until(
    () => popup.locator(".rec-pill").first().textContent(),
    (text) => text.trim() === `Recording · ${fresh.events.length}`,
  )
  await resizeInspector(popup)
  const session = popup.locator(".branch-row").filter({ hasText: "Session & hydration" }).first()
  await session.waitFor()
  assert.equal(await session.getAttribute("aria-expanded"), "false")
  await session.press("Enter")
  await popup.getByText("Wait for session fiber", { exact: true }).first().waitFor({ state: "visible" })
  await popup.locator(".span-row").filter({ hasText: "adopt" }).last().click()
  await popup.locator(".draw-value").first().waitFor()
  assert.equal(
    await popup.locator(".draw-value").first().textContent(),
    String(draws(fresh.events).find((e) => e.plan === "adopt").patches),
  )
  await popup.locator(".milestone.adoption").first().waitFor({ state: "attached" })
  assert.deepEqual(producers(fresh.events), [])
  const anchor = draws(fresh.events).find((e) => e.plan === "adopt")
  assert.ok(anchor.operationId, "Adoption needs a recorded cause")
  const chain = await rpc("get_chain", { operationId: anchor.operationId })
  assert.ok(chain.events.some((e) => e._tag === "NavigationStarted"))
  assert.ok(chain.events.some((e) => e.phase === "dom-patch"))
  await popup.locator(".causal-steps button").first().waitFor()
  await popup.getByRole("button", { name: "Isolate chain", exact: true }).first().click()
  await popup.locator(".rule-strip button").first().click()
  await popup.getByRole("tab", { name: "Instances" }).click()
  await popup.locator(".instance-row").first().waitFor()
  await popup.getByLabel("Search mounted instances").fill("weather")
  await popup.locator(".instance-row").filter({ hasText: "weather" }).first().waitFor()
  await popup.getByRole("button", { name: "Inspect weather-shell", exact: true }).click()
  const detail = popup.locator(".detail-col")
  const selectedAncestor = detail.locator('.anc-row.on[aria-selected="true"] .anc-name')
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "weather-shell",
  )
  const toggleFromPanel = async (name) => {
    const button = popup.locator(`button.inspect-tool[aria-label="${name}"]`)
    await button.click()
    await until(
      () => button.getAttribute("aria-pressed"),
      (value) => value === "true",
    )
    return button
  }
  const selectElement = async (target, activate) => {
    const pick = await toggleFromPanel("Pick")
    const overlay = p.locator("[data-adeptus-picker]")
    await overlay.waitFor({ state: "attached" })
    await p.bringToFront()
    await activate(target)
    await overlay.waitFor({ state: "detached" })
    await popup.bringToFront()
    await until(
      () => pick.getAttribute("aria-pressed"),
      (value) => value === "false",
    )
  }
  await selectElement(p.locator("#view h1.hero-city"), (el) => el.click())
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "AtmosphericStage",
  )
  const highlight = p.locator("[data-adeptus-highlight]")
  const expectHighlight = (name, preview) =>
    until(
      () =>
        highlight.evaluateAll((nodes) =>
          nodes.map((node) => ({
            name: node.shadowRoot.querySelector(".tip strong").textContent,
            preview: node.dataset.preview,
            visible: node.shadowRoot.querySelector(".box").getClientRects().length > 0,
          })),
        ),
      (marks) =>
        marks.length === 1 && marks[0].name === name && marks[0].preview === String(preview) && marks[0].visible,
    )
  await expectHighlight("AtmosphericStage", false)
  await detail
    .locator(".anc-name")
    .filter({ hasText: /^CinemaShell$/ })
    .hover()
  await expectHighlight("CinemaShell", true)
  assert.deepEqual(await selectedAncestor.allTextContents(), ["AtmosphericStage"])
  assert.equal(await detail.locator(".el-sel").textContent(), "h1.hero-city")
  assert.equal(await detail.locator(".xray-sec-sub").first().textContent(), "weather-city")
  // Child boxes can be non-empty even when the split panel clips the inspector to zero height.
  assert.ok(await detail.evaluate((el) => el.clientHeight > 0 && el.clientHeight >= el.parentElement.clientHeight - 2))
  await detail
    .locator(".anc-name")
    .filter({ hasText: /^CinemaShell$/ })
    .click()
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "CinemaShell",
  )
  await expectHighlight("CinemaShell", false)
  assert.equal(await detail.locator(".xray-sec-sub").first().textContent(), "weather-shell")
  await popup.keyboard.press("ArrowUp")
  await expectHighlight("weather-shell", true)
  assert.deepEqual(await selectedAncestor.allTextContents(), ["CinemaShell"])
  await popup.keyboard.press("Enter")
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "weather-shell",
  )
  await expectHighlight("weather-shell", false)
  await popup.keyboard.press("Escape")
  await highlight.waitFor({ state: "detached" })
  assert.equal(await detail.getByRole("switch", { name: "Highlight in app" }).getAttribute("aria-checked"), "false")
  const beforePick = p.url()
  await selectElement(p.locator("#view .ui-tab").last(), (el) => el.evaluate((node) => node.click()))
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "ForecastTabsBar",
  )
  assert.match(await detail.locator(".el-sel").textContent(), /^button.*\.ui-tab$/)
  assert.equal(p.url(), beforePick)
  const inspectorScroll = detail.locator(".ui-scroll-viewport")
  await inspectorScroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  assert.ok(await inspectorScroll.evaluate((el) => el.scrollTop > 0))
  await selectElement(p.locator("#view h1.hero-city"), (el) => el.click())
  await until(
    () => selectedAncestor.allTextContents(),
    (names) => names[0] === "AtmosphericStage",
  )
  assert.equal(await inspectorScroll.evaluate((el) => el.scrollTop), 0)
  const pick = await toggleFromPanel("Pick")
  await p.locator("[data-adeptus-picker]").waitFor({ state: "attached" })
  await p.keyboard.press("Escape")
  await p.locator("[data-adeptus-picker]").waitFor({ state: "detached" })
  await until(
    () => pick.getAttribute("aria-pressed"),
    (value) => value === "false",
  )
  const xray = await toggleFromPanel("X-Ray")
  const overlay = p.locator("[data-adeptus-xray]")
  await overlay.getByText("Close", { exact: true }).click()
  await overlay.waitFor({ state: "detached" })
  await until(
    () => xray.getAttribute("aria-pressed"),
    (value) => value === "false",
  )
  await popup.close()
  // Render Atmosphere in Node, with no browser router and no journal in the HTML.
  const producer = { url: address, runId: "weather-test", origin: "server", token: process.env.ROUTER_DEVTOOLS_TOKEN }
  const deliveries = []
  // The private Route.tree brand belongs to the module instance that created
  // the app. Resolve the handler and its services in that same SSR graph.
  const { Effect, Layer } = await server.ssrLoadModule("effect")
  const { Session } = await server.ssrLoadModule("@adeptus/core")
  const Cache = await server.ssrLoadModule("@adeptus/core/cache")
  const Templates = await server.ssrLoadModule("@adeptus/core/renderer/template")
  const { DocumentShell, ServerRouter } = await server.ssrLoadModule("@adeptus/core/server")
  const Headless = await server.ssrLoadModule("@adeptus/devtools/headless")
  const { app } = await server.ssrLoadModule("/src/app.ts")
  const { weatherReads } = await server.ssrLoadModule("/src/data.server.ts")
  const render = ServerRouter.handler(app, { cache: Cache.memory, requestLayer: () => weatherReads })
  const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
  const html = await Effect.runPromise(
    render(new Request(new URL("/city/zurich", address))).pipe(
      Effect.flatMap((response) => Effect.promise(() => response.text())),
      Effect.provide(
        Layer.mergeAll(
          Session.anonymous,
          Templates.layer,
          shell,
          Headless.layer({ ...producer, onError: (error) => deliveries.push(error.message) }),
        ),
      ),
    ),
  )
  assert.match(html, /Zurich/u)
  assert.deepEqual(deliveries, [])
  const headless = await request(new URL("/__adeptus/devtools/runs?run=weather-test", address)).then((r) => r.json())
  assert.ok(
    headless.events.some((e) => e._tag === "LoaderEnded" && e.origin === "server" && e.route === "weather-city"),
  )
  assert.ok(headless.events.every((e) => !("data" in e) && !("fields" in e)))
  const viewer = await context.newPage()
  viewer.setDefaultTimeout(6000)
  viewer.on("pageerror", (e) => issues.push(e.message))
  await viewer.goto(Headless.popoutUrl(producer))
  await viewer.locator(".run-layout .span-row").first().waitFor()
  assert.equal(await viewer.locator(".run-layout .inspect-tool").count(), 0)
  assert.ok(!(await viewer.content()).includes(producer.token))
  await viewer.close()
  console.log("Single panel, explicit chain, instance search and read-only Node capture passed")
  console.log("Pop-out history matches the MCP journal after reload", fresh.events.length)
  assert.deepEqual(issues, [])
  console.table(passes.map(({ plan, patches, mutations }) => ({ plan, patches, mutations })))
  console.log(engine.name(), "MCP, isolated navigation, Chaos and streaming passed")
} finally {
  await browser?.close()
  await server?.close()
  globalThis.fetch = request
  await rm(cacheDir, { recursive: true, force: true })
}
