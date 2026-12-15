import { once } from "node:events"
import { createServer } from "node:http"
import { DateTime, Effect, Schema, SubscriptionRef } from "effect"
import { HttpRouter } from "effect/http"
import { expect, it, onTestFinished } from "@effect/vitest"
import { WebSocket } from "ws"
import { requestOf, send } from "@adeptus/core/node"
import { mount } from "@adeptus/core/server/http"
import { catchUp, telemetryRoute } from "../src/live/feed"
import { OrbitLive } from "../src/live"
import { eventsPath, Frame, socketPath, Update } from "../src/live/protocol"
import { attachOrbitLive } from "../src/live/server"
import { appendFrame, frameAt, historyAt } from "../src/live/telemetry"

// The telemetry as the server entry mounts it, on a plain Node server, beside the
// operations sockets.
const open = async () => {
  const feed = mount(eventsPath, HttpRouter.toWebHandler(telemetryRoute, { disableLogger: true }))
  const http = createServer(async (req, res) => {
    const request = requestOf(req, res, new URL(req.url ?? "/", "http://" + req.headers.host))
    const response = feed.handleRequest(request)
    if (response === undefined) return void res.writeHead(404).end()
    await send(await response, res, request.signal)
  })
  const live = attachOrbitLive(http)
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  onTestFinished(async () => {
    live.close()
    http.closeAllConnections()
    await Promise.all([feed.dispose(), new Promise<void>((resolve) => http.close(() => resolve()))])
  })
  const address = http.address()
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  return "127.0.0.1:" + address.port
}

it.effect("builds the same minute on the server and the hydrating client, without opening either transport", () =>
  Effect.gen(function* () {
    const snapshot = Effect.gen(function* () {
      const live = yield* OrbitLive
      expect((yield* SubscriptionRef.get(live.link)).sequence).toBe(0)
      return yield* SubscriptionRef.get(live.history)
    }).pipe(Effect.provide(OrbitLive.layer))
    const server = yield* snapshot
    const client = yield* snapshot
    expect(server).toEqual(client)
    expect(server.aura).toHaveLength(60)
    const at = 1_770_000_000
    expect(appendFrame(historyAt(at * 1000), frameAt(at + 1, false))).toEqual(historyAt((at + 1) * 1000))
  }),
)

it("replays only the bounded tail, excluding the cursor itself", () => {
  expect(catchUp(2, 100).map((frame) => frame.sequence)).toEqual([89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100])
  expect(catchUp(100, 100)).toHaveLength(0)
  expect(catchUp(96, 100).every((frame) => frame.replay)).toBe(true)
  expect(catchUp(0, 100)[0]).toEqual(frameAt(100, false))
})

it("resumes SSE from the browser's Last-Event-ID in preference to the initial URL", async () => {
  const host = await open()
  const last = Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000) - 3
  const response = await fetch(`http://${host}${eventsPath}?after=1`, { headers: { "Last-Event-ID": String(last) } })
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  expect(response.headers.get("cache-control")).toContain("no-store")
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let body = ""
    while (!body.includes(`id: ${last + 3}\n`)) {
      const packet = await reader.read()
      if (packet.done) break
      body += packet.value
    }
    const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Frame))
    const frames = body
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => decode(line.slice(6)))
    expect(frames[0]).toEqual(frameAt(last + 1, true))
    expect(frames[2]).toEqual(frameAt(last + 3, true))
  } finally {
    await reader.cancel()
  }
})

it("synchronizes notes, refuses stale or invalid writes, and snapshots the winner on reconnect", async () => {
  const host = await open()
  const connect = async () => {
    const peer = new WebSocket(`ws://${host}${socketPath}`, { origin: "http://" + host })
    const log: Update[] = []
    const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Update))
    peer.on("message", (data) => log.push(decode(Buffer.isBuffer(data) ? data.toString("utf8") : undefined)))
    await once(peer, "open")
    await expect.poll(() => log.length).toBe(1)
    return { peer, last: () => log.at(-1) }
  }
  const first = await connect()
  const second = await connect()
  await expect.poll(first.last).toMatchObject({ peers: 2 })
  first.peer.send(JSON.stringify({ version: 0, note: "A" }))
  await expect.poll(first.last).toMatchObject({ result: "saved" })
  await expect.poll(second.last).toMatchObject({ result: "sync", shared: { version: 1, note: "A" } })
  second.peer.send(JSON.stringify({ version: 0, note: "B" }))
  await expect.poll(second.last).toMatchObject({ result: "conflict", shared: { version: 1, note: "A" } })
  first.peer.send("broken JSON")
  await expect.poll(first.last).toMatchObject({ result: "invalid" })
  second.peer.close()
  await expect.poll(first.last).toMatchObject({ peers: 1 })
  const restored = await connect()
  expect(restored.last()?.shared).toMatchObject({ version: 1, note: "A", events: [{ version: 1, text: "A" }] })
})
