// Run against Órbita's development server. Commands address only this run's
// browser tab, even if other consoles are connected to the same Vite bridge.
import assert from "node:assert/strict"
import { setTimeout as sleep } from "node:timers/promises"
import { chromium } from "playwright"
import { toolsAt } from "./mcp-client.mjs"

const base = new URL(process.env.ORBIT_URL ?? "http://localhost:5180")
const call = toolsAt(base)

const reads = (events) => events.filter((event) => event._tag === "ResourceReadRecorded")
const describe = (events) => ({
  cache: events
    .filter((event) => event._tag === "CacheHit")
    .map((event) => event.route)
    .join(", "),
  resources: reads(events)
    .map(({ resource, source, outcome, storable }) =>
      [resource, source, outcome, ...(storable === false ? ["no-store"] : [])].join("/"),
    )
    .join(" → "),
  patches: events
    .filter((event) => event.phase === "dom-patch")
    .map((event) => event.plan)
    .join(", "),
})

async function until(label, read, accept) {
  const deadline = performance.now() + 15_000
  let last
  do {
    last = await read()
    if (accept(last)) return last
    await sleep(120)
  } while (performance.now() < deadline)
  assert.fail(`${label} not observed. ${JSON.stringify(last.events ? describe(last.events) : last).slice(0, 900)}`)
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))

  // Count frames independently of the router journal, without instrumenting
  // the app, storing payloads or writing to the operator notebook.
  const cdp = await page.context().newCDPSession(page)
  const feeds = new Set()
  const network = { sse: 0, ws: 0 }
  cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (new URL(request.url).pathname === "/orbit/telemetry") feeds.add(requestId)
  })
  cdp.on("Network.eventSourceMessageReceived", ({ requestId }) => {
    if (feeds.has(requestId)) network.sse++
  })
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname === "/orbit/ops") socket.on("framereceived", () => network.ws++)
  })
  await cdp.send("Network.enable")

  const initial = "/?sat=terra"
  const response = await page.goto(new URL(initial, base).href, { timeout: 35000 })
  assert.equal(response?.status(), 200)
  await page.locator("html[data-app-ready]").waitFor()
  const tabId = await page.evaluate(() => sessionStorage.getItem("adeptus:devtools:tabId"))
  assert.ok(tabId, "DevTools must be active in the test tab")
  await until(
    "isolated Vite session",
    () => call("list_tabs"),
    ({ tabs }) => tabs.some((tab) => tab.tabId === tabId),
  )

  const trace = (cursor) => call("get_trace", { tabId, cursor, limit: 2000 })
  const terra = await until(
    initial,
    () => trace(0),
    ({ events }) =>
      events.some((e) => e._tag === "HydrationDecided" && e.adopted) &&
      events.some((e) => e._tag === "LateEntrySettled" && e.outcome === "arrived") &&
      reads(events).some((e) => e.resource === "passes" && e.source === "stream" && e.outcome === "success"),
  )
  console.log(initial, describe(terra.events))

  const navigate = async (mode, cursor) => {
    const href = "/streaming?mode=" + mode
    const command = await call("navigate", { tabId, href })
    assert.equal(command.status, "dispatched")
    await page.waitForURL(new URL(href, base).href)
    const next = await until(
      href,
      () => trace(cursor),
      ({ events }) => {
        const settled = reads(events).filter((e) => e.route === "streaming" && e.outcome !== "interrupted")
        return (
          events.some((e) => e._tag === "NavigationEnded" && e.outcome === "committed") &&
          ["attitude", "thermal", "spectrum"].every((resource) => settled.some((e) => e.resource === resource))
        )
      },
    )
    assert.ok(!next.truncated, "Trace retention was exceeded")
    const states = Object.entries({
      Inclinación: "ready",
      Temperatura: mode === "fault" ? "error" : "ready",
      Frecuencia: "ready",
    })
    await Promise.all(
      states.map(([name, status]) =>
        page
          .locator(`#view [data-packet="${status}"]`)
          .filter({ has: page.getByRole("heading", { name }) })
          .waitFor({ timeout: 5000 }),
      ),
    )
    await page.locator('[data-kind="Navegación"] [data-read-count="1"][data-arrival]').nth(2).waitFor({ timeout: 5000 })
    console.log(href, describe(next.events))
    return next
  }
  const fault = await navigate("fault", terra.cursor)
  assert.ok(reads(fault.events).some((e) => e.resource === "thermal" && e.outcome === "failure"))
  assert.ok(
    ["attitude", "spectrum"].every((name) =>
      reads(fault.events).some((e) => e.resource === name && e.outcome === "success"),
    ),
  )
  const reverse = await navigate("reverse", fault.cursor)
  const settled = reads(reverse.events).filter((e) => e.route === "streaming" && e.outcome === "success")
  assert.ok(["attitude", "thermal", "spectrum"].every((resource) => settled.some((e) => e.resource === resource)))
  assert.ok(
    settled.some((e) => e.resource === "spectrum" && e.storable === false),
    "Spectrum must remain no-store",
  )
  assert.ok(
    reverse.events.some((e) => e._tag === "CacheHit" && e.route === "streaming"),
    "Expected warm mission loader",
  )

  await until(
    "SSE and WS frames",
    () => network,
    (n) => n.sse > 0 && n.ws > 0,
  )
  const { events } = await trace(0)
  const tags = [...new Set(events.map((e) => e._tag))]
  const explicit = tags.filter((tag) => /sse|websocket|eventsource/i.test(tag))
  console.log("Transportes", { tramasEnElNavegador: network, etiquetasExplicitasEnMCP: explicit })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
