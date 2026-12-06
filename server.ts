// The demo with its first screen rendered on the server: `npm run dev:ssr`.
// Vite in middleware mode serves the client's modules and the demo's API, and loads
// the server's entry (src/entry-server.ts) for each page, handed a standard Request.
// Everything Node-specific is here: the router's handler takes a Request and gives a
// Response, and would run as it is in a Worker.
import { readFileSync } from "node:fs"
import { createServer as createHttpServer } from "node:http"
import type { IncomingMessage } from "node:http"
import { createServer } from "vite"

/** The Node request as a standard one: what the router's handler takes, on any runtime. */
const requestOf = (incoming: IncomingMessage, url: URL) => {
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  return new Request(url, { method: incoming.method ?? "GET", headers })
}

/** Starts the server on a port; resolves once it listens, with what closes it. */
export const startSsr = async (port: number) => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" })
  const server = createHttpServer((incoming, outgoing) => {
    // Vite's own middlewares first (the client's modules, the demo's API); a page after.
    vite.middlewares(incoming, outgoing, async () => {
      const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
      if (incoming.method !== "GET" || !(incoming.headers.accept ?? "").includes("text/html")) {
        outgoing.statusCode = 404
        return outgoing.end()
      }
      try {
        const template = await vite.transformIndexHtml(url.pathname, readFileSync("index.html", "utf8"))
        const { render } = await vite.ssrLoadModule("/src/entry-server.ts")
        const response: Response = await render(requestOf(incoming, url), template)
        outgoing.statusCode = response.status
        response.headers.forEach((value, name) => outgoing.setHeader(name, value))
        outgoing.end(await response.text())
      } catch (error) {
        vite.ssrFixStacktrace(error as Error)
        console.error(error)
        outgoing.statusCode = 500
        outgoing.end(String(error))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(port, resolve))
  return {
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
