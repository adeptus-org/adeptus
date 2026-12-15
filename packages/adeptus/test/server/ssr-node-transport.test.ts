import { request, type IncomingMessage, type Server, type ServerResponse, type RequestListener } from "node:http"
import type { AddressInfo } from "node:net"
import { setImmediate } from "node:timers/promises"
import { afterEach, expect, it, vi } from "vitest"
import { startSsr } from "../../src/vite/index"
import { send } from "../../src/node"
import type { ServerEntry } from "../../src/vite/index"

// Exercise real sockets and pipeline with an in-memory template and renderer.
type Render = (request: Request) => Promise<Response>
type Wrap = (outgoing: ServerResponse) => void
const fixture = vi.hoisted(() => ({
  server: undefined as Server | undefined,
  handle: undefined as Awaited<ReturnType<typeof startSsr>> | undefined,
  errors: [] as Array<unknown>,
  render: undefined as Render | undefined,
  endpoint: undefined as ServerEntry["handleRequest"],
  wrap: undefined as Wrap | undefined,
  handled: Promise.withResolvers<void>(),
}))
vi.mock("node:http", async (importOriginal) => {
  const http = await importOriginal<typeof import("node:http")>()
  return {
    ...http,
    createServer: (handle: RequestListener) => {
      fixture.server = http.createServer((incoming, outgoing) => {
        fixture.wrap?.(outgoing)
        return handle(incoming, outgoing)
      })
      return fixture.server
    },
  }
})
vi.mock("node:fs/promises", () => ({ readFile: async () => "<html></html>" }))
vi.mock("vite", () => ({
  createServer: async () => ({
    middlewares: (_incoming: IncomingMessage, _outgoing: ServerResponse, serve: () => Promise<void>) =>
      serve().then(fixture.handled.resolve, fixture.handled.reject),
    transformIndexHtml: async () => "<html></html>",
    ssrLoadModule: async () => ({ render: fixture.render, handleRequest: fixture.endpoint }),
    ssrFixStacktrace: (error: unknown) => fixture.errors.push(error),
    close: async () => {},
  }),
}))

const open = async (render: Render, wrap?: Wrap, method = "GET", body?: URLSearchParams): Promise<IncomingMessage> => {
  fixture.render = render
  fixture.wrap = wrap
  fixture.handled = Promise.withResolvers()
  fixture.errors = []
  fixture.handle = await startSsr({ root: "/fixture", port: 0 })
  const url = "http://127.0.0.1:" + (fixture.server!.address() as AddressInfo).port
  return new Promise((resolve, reject) => {
    const headers = body
      ? { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }
      : { accept: "text/html" }
    request(url, { method, headers }, resolve).on("error", reject).end(body?.toString())
  })
}
afterEach(async () => {
  fixture.endpoint = undefined
  fixture.server?.closeAllConnections()
  await fixture.handle?.close()
})

it("interrupts the request when the socket closes between chunks and treats the disconnect as completion", async () => {
  const aborted = Promise.withResolvers<void>()
  const client = await open(
    async (request) =>
      new Response(
        new ReadableStream({
          start(controller) {
            request.signal.addEventListener(
              "abort",
              () => {
                controller.close()
                aborted.resolve()
              },
              { once: true },
            )
            controller.enqueue(new TextEncoder().encode("prefix"))
          },
        }),
      ),
  )
  const { value: chunk } = await client.iterator({ destroyOnReturn: false }).next()
  expect(chunk.toString()).toBe("prefix")
  client.destroy()
  await aborted.promise
  await fixture.handled.promise
  expect(fixture.errors).toEqual([])
})

it("waits for drain before writing a second chunk", async () => {
  const written = Promise.withResolvers<void>()
  let writes = 0
  let release!: () => void
  const client = open(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const text of ["one", "two", "three"]) controller.enqueue(new TextEncoder().encode(text))
            controller.close()
          },
        }),
      ),
    (outgoing) => {
      const write = outgoing.write.bind(outgoing)
      outgoing.write = (...args) => {
        writes++
        const result = Reflect.apply(write, outgoing, args)
        if (writes !== 1) return result
        release = () => outgoing.emit("drain")
        written.resolve()
        return false
      }
    },
  )
  await written.promise
  await setImmediate()
  expect(writes).toBe(1)
  release()
  let body = ""
  for await (const chunk of await client) body += chunk.toString()
  await fixture.handled.promise
  expect(body).toBe("onetwothree")
  expect(fixture.errors).toEqual([])
})

it("serves a HEAD document with separate cookies and closes its unused stream", async () => {
  const cancel = vi.fn()
  const response = await open(
    async (request) => {
      expect(request.method).toBe("HEAD")
      return new Response(new ReadableStream({ cancel }), {
        headers: [
          ["set-cookie", "one=1"],
          ["set-cookie", "two=2"],
        ],
      })
    },
    undefined,
    "HEAD",
  )
  expect(response.statusCode).toBe(200)
  expect(response.headers["set-cookie"]).toEqual(["one=1", "two=2"])
  for await (const chunk of response) expect.unreachable(String(chunk))
  await fixture.handled.promise
  expect(cancel).toHaveBeenCalledTimes(1)
})

it("leaves POST to the project's own middleware before rendering documents", async () => {
  const render = vi.fn(async () => new Response("page"))
  const response = await open(render, undefined, "POST")
  expect(response.statusCode).toBe(404)
  response.resume()
  await fixture.handled.promise
  expect(render).not.toHaveBeenCalled()
})

it("passes the native form body through the server entry without rendering the document", async () => {
  fixture.endpoint = async (request) => Response.json((await request.formData()).getAll("item"))
  const render = vi.fn(async () => new Response("page"))
  const response = await open(
    render,
    undefined,
    "POST",
    new URLSearchParams([
      ["item", "café"],
      ["item", "pan"],
    ]),
  )
  expect(response.statusCode).toBe(200)
  let json = ""
  for await (const chunk of response) json += chunk
  expect(JSON.parse(json)).toEqual(["café", "pan"])
  expect(render).not.toHaveBeenCalled()
})

it("releases a late response without writing to a disconnected client", async () => {
  const cancel = vi.fn()
  let socket: ServerResponse | undefined
  const response = await open(
    async () => {
      if (!socket) throw new Error("Missing socket")
      await send(new Response(new ReadableStream({ cancel }), { status: 201 }), socket, AbortSignal.abort())
      expect(socket.headersSent).toBe(false)
      expect(socket.statusCode).toBe(200)
      return new Response("still open")
    },
    (outgoing) => {
      socket = outgoing
    },
  )
  response.resume()
  await fixture.handled.promise
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(fixture.errors).toEqual([])
})
