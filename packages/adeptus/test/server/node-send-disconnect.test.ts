// A reader that leaves while a response streams is the end of that response, not a
// failure: `send` settles, so a handler that awaits it in its own Node server leaves no
// rejection behind (on Node 24 one would end the process).
import { once } from "node:events"
import { createServer, request } from "node:http"
import { expect, it, onTestFinished } from "vitest"
import { requestOf, send } from "../../src/node"

/** How `send` ended. */
type Outcome = { readonly settled: true } | { readonly settled: false; readonly error: unknown }
const outcomeOf = (sending: Promise<void>, report: (outcome: Outcome) => void) =>
  sending.then(
    () => report({ settled: true }),
    (error: unknown) => report({ settled: false, error }),
  )

it("settles when the reader leaves while the body streams", async () => {
  const sent = Promise.withResolvers<Outcome>()
  const firstChunk = Promise.withResolvers<void>()
  const server = createServer((incoming, outgoing) => {
    const req = requestOf(incoming, outgoing, new URL(incoming.url ?? "/", "http://localhost"))
    // A body that sends one chunk, then never ends on its own.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("first"))
      },
    })
    void outcomeOf(send(new Response(body), outgoing, req.signal), sent.resolve)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  const client = request({ host: "127.0.0.1", port: address.port, path: "/" }, (response) => {
    response.once("data", () => firstChunk.resolve())
  })
  client.on("error", () => undefined)
  client.end()
  await firstChunk.promise
  client.destroy()
  expect(await sent.promise).toEqual({ settled: true })
})

it("still rejects when the body itself fails", async () => {
  const sent = Promise.withResolvers<Outcome>()
  const server = createServer((incoming, outgoing) => {
    const req = requestOf(incoming, outgoing, new URL(incoming.url ?? "/", "http://localhost"))
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("the body broke"))
      },
    })
    void outcomeOf(send(new Response(body), outgoing, req.signal), sent.resolve)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener")
  const client = request({ host: "127.0.0.1", port: address.port, path: "/" })
  client.on("error", () => undefined)
  client.end()
  const outcome = await sent.promise
  client.destroy()
  expect(outcome).toEqual({ settled: false, error: new Error("the body broke") })
})
