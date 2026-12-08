// The demo with its first screen rendered on the server: `npm run dev:ssr`.
// Vite in middleware mode serves the client's modules and the demo's API, and loads
// the server's entry (src/demo/entry.server.ts) for each page, handed a standard Request.
// Everything Node-specific is here: the router's handler takes a Request and gives a
// Response, and would run as it is in a Worker.
import { readFileSync } from "node:fs"
import { pipeline } from "node:stream/promises"
import { createServer as createHttpServer } from "node:http"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createServer } from "vite"

/** The Node request as a standard one: what the router's handler takes, on any runtime.
 * Aborted when the client goes away before the response has ended. */
export const requestOf = (incoming: IncomingMessage, outgoing: ServerResponse, url: URL) => {
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  const controller = new AbortController()
  if (outgoing.destroyed) controller.abort()
  else outgoing.once("close", () => {
    if (!outgoing.writableFinished) controller.abort()
  })
  return new Request(url, { method: incoming.method ?? "GET", headers, signal: controller.signal })
}

/** Sends a standard response's body as it comes: a streamed page's chunks are written
 * as the server has them, not once it has all of them. */
export const send = async (response: Response, outgoing: ServerResponse, signal: AbortSignal) => {
  outgoing.statusCode = response.status
  response.headers.forEach((value, name) => outgoing.setHeader(name, value))
  if (!response.body) return outgoing.end()
  await pipeline(response.body, outgoing, { signal })
}

/** Starts the server on a port; resolves once it listens, with what closes it. */
export const startSsr = async (port: number) => {
  const server = createHttpServer((incoming, outgoing) => {
    // Vite's own middlewares first (the client's modules, the demo's API); a page after.
    vite.middlewares(incoming, outgoing, async () => {
      const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
      if (incoming.method !== "GET" || !(incoming.headers.accept ?? "").includes("text/html")) {
        outgoing.statusCode = 404
        return outgoing.end()
      }
      const request = requestOf(incoming, outgoing, url)
      try {
        const publicDemo = /^\/public-demo(?:\/|$)/.test(url.pathname)
        const htmlFile = publicDemo ? "public-demo/index.html" : "index.html"
        const entry = publicDemo ? "/src/public-demo/entry.server.ts" : "/src/demo/entry.server.ts"
        const template = await vite.transformIndexHtml(url.pathname, readFileSync(htmlFile, "utf8"))
        const { render } = await vite.ssrLoadModule(entry)
        if (request.signal.aborted) return
        const response: Response = await render(request, template)
        await send(response, outgoing, request.signal)
      } catch (error) {
        // The browser left this document. Its request scope and body are already interrupted.
        if (request.signal.aborted) return
        vite.ssrFixStacktrace(error as Error)
        console.error(error)
        if (!outgoing.headersSent) outgoing.statusCode = 500
        outgoing.end(outgoing.headersSent ? undefined : String(error))
      }
    })
  })
  const vite = await createServer({ server: { middlewareMode: true, ws: { server } }, appType: "custom", logLevel: "error" })
  await new Promise<void>((resolve) => server.listen(port, resolve))
  return {
    port: (server.address() as import("node:net").AddressInfo).port,
    close: async () => {
      server.close()
      await vite.close()
    },
  }
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 5174)
  await startSsr(port)
  console.log(`SSR: http://localhost:${port}`)
}
