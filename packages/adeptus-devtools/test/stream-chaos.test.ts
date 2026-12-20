import { once } from "node:events"
import { createServer } from "node:http"
import { Effect } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { StreamId } from "../src/EventSourceUrl"
import { eventSourceUrl } from "../src/Transport"
import { interceptStream, streamChaos } from "../src/vite/StreamChaos"

it("drops only a marked stream and rejects its own retry exactly once", async () => {
  const tab = streamChaos(crypto.randomUUID())
  const path = "/api/turns/42/events?q=a%20b&q=c"
  const mark = eventSourceUrl(path).pipe(Effect.provideService(StreamId, tab.id))
  const first = Effect.runSync(mark)
  const other = Effect.runSync(mark)
  const seen: Array<string | undefined> = []
  const server = createServer((req, res) =>
    interceptStream(
      req,
      res,
      () => {
        seen.push(req.url)
        res.writeHead(200, { "content-type": "text/event-stream" })
        res.write("data: open\n\n")
      },
      (id) => (id === tab.id ? tab : undefined),
    ),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(() => {
    tab.dispose()
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  const open = (url: string) =>
    fetch(`http://127.0.0.1:${address.port}${url}`, { headers: { accept: "text/event-stream" } })
  const plain = await open(path)
  const marked = await open(first)
  expect(tab.drop("/api/turns/:id/other", 502)).toBe(0)
  expect(tab.drop("/api/turns/:id/events", 502)).toBe(1)
  await expect(marked.text()).rejects.toThrow()
  const fresh = await open(other)
  expect(fresh.status).toBe(200)
  expect((await open(first)).status).toBe(502)
  const resumed = await open(first)
  expect(resumed.status).toBe(200)
  expect(seen).toEqual([path, path, path, path])
  for (const response of [plain, fresh, resumed]) await response.body?.cancel()
})
