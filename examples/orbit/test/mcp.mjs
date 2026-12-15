// Run against Orbit's development server. Commands address only this run's
// browser tab, even if other consoles are connected to the same Vite bridge.
import assert from "node:assert/strict"
import { setTimeout as sleep } from "node:timers/promises"
import { chromium } from "playwright"
import { toolsAt } from "./mcp-client.mjs"

const base = new URL(process.env.ORBIT_URL ?? "http://localhost:5180")
const call = toolsAt(base)

const reads = (events) => events.filter((event) => event._tag === "ResourceReadRecorded")
const screens = (events) => events.filter((event) => event._tag === "ScreenIdentityRecorded")
const describe = (events) => ({
  screens: screens(events)
    .map((e) => `${e.previousScreenId} → ${e.screenId} (${e.reason})`)
    .join(", "),
  cache: events
    .filter((event) => event._tag === "CacheHit")
    .map((event) => event.route)
    .join(", "),
  resources: reads(events)
    .map(({ resource, source, outcome, fetchStatus, storable }) =>
      [
        resource,
        source,
        outcome,
        ...(fetchStatus ? [fetchStatus] : []),
        ...(storable === false ? ["no-store"] : []),
      ].join("/"),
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

// The router cancels the form navigation. Playwright can keep waiting for
// it before resolving a second locator, so use the same visible button twice.
async function verifyRefreshes(page, trace, cursor) {
  const button = page.getByRole("button", { name: "Refresh passes" })
  await button.scrollIntoViewIfNeeded()
  const box = await button.boundingBox()
  assert.ok(box)
  const seen = new Set()
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const result = await until(
      "passes refresh and DOM delivery",
      () => trace(cursor),
      ({ events }) => {
        const read = reads(events).find((e) => e.resource === "passes" && e.source === "network")
        return read?.operationId && events.some((e) => e.phase === "dom-patch" && e.operationId === read.operationId)
      },
    )
    const { events } = result
    const action = events.find((e) => e._tag === "ActionRun" && e.status === "pending")
    const expiration = events.find((e) => e._tag === "KeysExpired")
    const read = reads(events).find((e) => e.resource === "passes" && e.source === "network")
    assert.ok(action?.operationId && expiration?.operationId)
    assert.deepEqual(expiration.parentIds, [action.operationId])
    assert.deepEqual(read.parentIds, [expiration.operationId])
    assert.equal(read.fetchStatus, 200)
    for (const id of [action.operationId, expiration.operationId, read.operationId]) {
      assert.ok(!seen.has(id), "Repeated saves must start independent chains")
      seen.add(id)
    }
    cursor = result.cursor
  }
  console.log("Two independent action → expiration → passes → DOM chains")
  return cursor
}

async function exerciseChannels(page) {
  const channel = (id, state) => page.locator(`[data-channel="${id}"][data-state="${state}"]`)
  const control = async (id, from, action, to) => {
    await channel(id, from).getByRole("button", { name: action, exact: true }).click()
    await channel(id, to).waitFor()
  }
  const stat = async (label) => Number(await page.locator(`[data-stat="${label}"]`).textContent())
  await channel("ws", "online").waitFor()
  await control("sse", "online", "Pause", "paused")
  const before = await stat("Sequence")
  assert.ok(before > 0)

  // The source emits once per second and replays only its last 12 frames.
  // Outwait that window while the other connection drops and rejoins.
  await Promise.all([
    sleep(14_000),
    control("ws", "online", "Simulate disconnect", "offline").then(() => channel("ws", "online").waitFor()),
  ])
  await control("sse", "paused", "Resume", "online")
  await until(
    "replay burst in Orbit",
    () => stat("Replayed"),
    (n) => n >= 12,
  )
  await control("sse", "online", "Pause", "paused")
  await control("ws", "online", "Pause", "paused")
  return { before, replayed: await stat("Replayed"), missing: await stat("Missed") }
}

async function verifyTransportTrace(trace, network, { before, replayed, missing }) {
  // Pausing both feeds closes their current windows, making the totals stable.
  const recorded = (events, transport) =>
    events.filter((e) => e._tag === "TransportRecorded" && e.transport === transport)
  const result = await until(
    "transport close and flush in MCP",
    () => trace(0),
    ({ events }) =>
      Object.keys(network).every((transport) =>
        recorded(events, transport).some((e) => e.phase === "closed" && e.attempt === 2),
      ),
  )
  assert.ok(!result.truncated)
  const live = result.events.filter((e) => e._tag === "TransportRecorded")
  assert.equal(new Set(live.map((e) => e.scopeId)).size, 1, "Both channels share the same shell mount")
  assert.equal(new Set(live.map((e) => e.channelId)).size, 2, "SSE and WebSocket have independent identities")
  const totals = {}
  for (const [transport, frames] of Object.entries(network)) {
    const events = recorded(result.events, transport)
    assert.ok(
      events.every(
        (e) => e.route === "orbit-shell" && e.seq === 0 && Number.isInteger(e.scopeId) && Number.isInteger(e.channelId),
      ),
    )
    assert.equal(
      new Set(events.map((e) => e.channelId)).size,
      1,
      "Transport channel must survive navigation and retries",
    )
    assert.deepEqual(
      events.filter((e) => e.phase !== "activity" && e.phase !== "gap").map((e) => [e.phase, e.attempt]),
      [
        ["connecting", 1],
        ["open", 1],
        ["closed", 1],
        ["reconnecting", 2],
        ["open", 2],
        ["closed", 2],
      ],
    )
    assert.ok(
      result.spans.some(
        (span) =>
          recorded(
            span.events.map((index) => result.events[index]),
            transport,
          ).length > 0,
      ),
    )
    const containsPayload = /"(?:data|payload|samples|shared|note|text|url|body|headers)":|\/orbit\//i
    assert.ok(!containsPayload.test(JSON.stringify(events)), "Transport events must contain metadata only")
    const activity = events.filter((e) => e.phase === "activity")
    const delivered = activity.reduce((total, e) => total + e.messages, 0)
    // A frame counted by Chromium can be in flight when either attempt closes.
    assert.ok(
      delivered >= 2 && delivered <= frames && frames - delivered <= 2,
      `${transport}: ${delivered} delivered of ${frames}`,
    )
    totals[transport] = { frames, delivered, windows: activity.length }
  }
  const sse = recorded(result.events, "sse")
  const recovered = sse.filter((e) => e.phase === "activity" && e.attempt === 2)
  assert.ok(
    recovered.some((e) => e.messages > 1),
    "Replay must be aggregated",
  )
  assert.equal(
    recovered.reduce((total, e) => total + (e.replayed ?? 0), 0),
    replayed,
  )
  assert.ok(missing > 0)
  const gaps = sse.filter((e) => e.phase === "gap")
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0].attempt, 2)
  assert.equal(gaps[0].missing, missing)
  assert.equal(gaps[0].firstSequence, before + 1)
  assert.equal(gaps[0].lastSequence, before + missing)
  console.log("Transports", { ...totals, missing, replayed })
}

// A short successful response makes EventSource reconnect by itself. This
// follows a different path from interrupting and restarting a channel fiber.
async function verifyNativeReconnect(page, trace) {
  await page.route(
    "**/orbit/telemetry?*",
    (route) => route.fulfill({ status: 200, contentType: "text/event-stream", body: "retry: 100\n\n: end\n\n" }),
    { times: 1 },
  )
  await page.locator('[data-channel="sse"]').getByRole("button", { name: "Resume", exact: true }).click()
  const { events } = await until(
    "automatic EventSource retry",
    () => trace(0),
    ({ events }) =>
      events.some(
        (e) => e._tag === "TransportRecorded" && e.transport === "sse" && e.attempt === 4 && e.phase === "activity",
      ),
  )
  const feed = events.filter((e) => e._tag === "TransportRecorded" && e.transport === "sse")
  assert.equal(new Set(feed.map((e) => e.channelId)).size, 1)
  assert.deepEqual(
    feed
      .filter((e) => e.attempt >= 3)
      .slice(0, 5)
      .map((e) => e.phase),
    ["reconnecting", "open", "closed", "reconnecting", "open"],
  )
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
  const network = { sse: 0, websocket: 0 }
  let sent = 0
  cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (new URL(request.url).pathname === "/orbit/telemetry") feeds.add(requestId)
  })
  cdp.on("Network.eventSourceMessageReceived", ({ requestId }) => {
    if (feeds.has(requestId)) network.sse++
  })
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/orbit/ops") return
    socket.on("framereceived", () => network.websocket++)
    socket.on("framesent", () => sent++)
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

  const trace = (cursor) => call("get_trace", { tabId, cursor, limit: 500 })
  const terra = await until(
    initial,
    () => trace(0),
    ({ events }) =>
      events.some((e) => e._tag === "HydrationDecided" && e.adopted) &&
      events.some((e) => e._tag === "LateEntrySettled" && e.outcome === "arrived") &&
      reads(events).some((e) => e.resource === "passes" && e.source === "stream" && e.outcome === "success"),
  )
  console.log(initial, describe(terra.events))
  assert.ok(
    reads(terra.events)
      .filter((e) => e.source === "stream")
      .every((e) => !("fetchStatus" in e)),
  )
  const hydration = terra.events.find((e) => e._tag === "HydrationDecided" && e.adopted)
  const initialNavigation = terra.events.find((e) => e._tag === "NavigationStarted" && e.origin !== "server")
  assert.ok(hydration.operationId)
  assert.deepEqual(initialNavigation.parentIds, [hydration.operationId])
  const [monitor] = screens(terra.events)
  assert.equal(monitor.reason, "initial")
  assert.equal(monitor.previousKey, null)
  assert.ok(monitor.nextKey)

  // Selecting another satellite changes a deferred query, keeping the Mission page.
  const canvas = await page.locator(".planet canvas").elementHandle()
  const selection = "/?sat=aura"
  assert.equal((await call("navigate", { tabId, href: selection })).status, "dispatched")
  await page.waitForURL(new URL(selection, base).href)
  const aura = await until(
    selection,
    () => trace(terra.cursor),
    ({ events }) =>
      events.some((e) => e._tag === "NavigationEnded" && e.outcome === "committed") &&
      reads(events).some((e) => e.resource === "passes" && e.outcome === "success"),
  )
  console.log(selection, describe(aura.events))
  const [retained] = screens(aura.events)
  assert.equal(screens(aura.events).length, 1)
  assert.equal(retained.reason, "reused")
  assert.equal(retained.previousScreenId, monitor.screenId)
  assert.equal(retained.screenId, monitor.screenId)
  assert.equal(retained.previousKey, monitor.nextKey)
  assert.equal(retained.nextKey, monitor.nextKey)
  assert.equal(await canvas.evaluate((el) => el.isConnected), true)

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
      Inclination: "ready",
      Temperature: mode === "fault" ? "error" : "ready",
      Frequency: "ready",
    })
    await Promise.all(
      states.map(([name, status]) =>
        page
          .locator(`#view [data-packet="${status}"]`)
          .filter({ has: page.getByRole("heading", { name }) })
          .waitFor({ timeout: 5000 }),
      ),
    )
    await page.locator('[data-kind="Navigation"] [data-read-count="1"][data-arrival]').nth(2).waitFor({ timeout: 5000 })
    console.log(href, describe(next.events))
    return next
  }
  const refreshed = await verifyRefreshes(page, trace, aura.cursor)
  const fault = await navigate("fault", refreshed)
  // Both routes read Mission. Sharing that key cannot keep a different page mounted.
  const [replaced] = screens(fault.events)
  assert.equal(replaced.reason, "route-changed")
  assert.equal(replaced.previousScreenId, retained.screenId)
  assert.ok(replaced.screenId > retained.screenId)
  assert.equal(replaced.previousKey, replaced.nextKey)
  assert.equal(await canvas.evaluate((el) => el.isConnected), false)
  assert.ok(
    reads(fault.events).some((e) => e.resource === "thermal" && e.outcome === "failure" && e.fetchStatus === 503),
  )
  assert.ok(
    ["attitude", "spectrum"].every((name) =>
      reads(fault.events).some((e) => e.resource === name && e.outcome === "success" && e.fetchStatus === 200),
    ),
  )
  const reverse = await navigate("reverse", fault.cursor)
  const settled = reads(reverse.events).filter((e) => e.route === "streaming" && e.outcome === "success")
  assert.ok(
    ["attitude", "thermal", "spectrum"].every((resource) =>
      settled.some((e) => e.resource === resource && e.fetchStatus === 200),
    ),
  )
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
    (n) => n.sse > 0 && n.websocket > 0,
  )
  const href = "/operations"
  assert.equal((await call("navigate", { tabId, href })).status, "dispatched")
  await page.waitForURL(new URL(href, base).href)
  const counters = await exerciseChannels(page)
  assert.equal(sent, 0, "The test must not send notebook edits")

  await verifyTransportTrace(trace, network, counters)
  await verifyNativeReconnect(page, trace)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
