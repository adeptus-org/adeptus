import { readFile } from "node:fs/promises"
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { resolve } from "node:path"
import { pipeline } from "node:stream/promises"
import { createServer } from "vite"

/** A document request with a signal scoped to the client's connection. */
export const requestOf = (incoming: IncomingMessage, outgoing: ServerResponse, url: URL): Request => {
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

/** Send the renderer's response with backpressure and abort its stream on disconnect. */
export async function send(response: Response, outgoing: ServerResponse, signal: AbortSignal): Promise<void> {
  outgoing.statusCode = response.status
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") outgoing.setHeader(name, value)
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length) outgoing.setHeader("set-cookie", cookies)
  if (outgoing.req.method === "HEAD" || !response.body) {
    await response.body?.cancel()
    outgoing.end()
    return
  }
  await pipeline(response.body, outgoing, { signal })
}

export interface SsrOptions {
  /** The Vite project containing index.html and src/entry.server.ts. */
  readonly root: string
  readonly port: number
}

/** Serve Vite middleware and render document navigations using the project's server entry. */
export async function startSsr({ root, port }: SsrOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createHttpServer((incoming, outgoing) => {
    vite.middlewares(incoming, outgoing, async () => {
      if ((incoming.method !== "GET" && incoming.method !== "HEAD") ||
        !(incoming.headers.accept ?? "*/*").match(/text\/html|\*\/\*/)) {
        outgoing.writeHead(404).end()
        return
      }
      try {
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
        const request = requestOf(incoming, outgoing, url)
        const template = await vite.transformIndexHtml(url.pathname, await readFile(resolve(root, "index.html"), "utf8"))
        const { render } = await vite.ssrLoadModule("/src/entry.server.ts")
        if (request.signal.aborted) return
        const response: Response = await render(request, template)
        await send(response, outgoing, request.signal)
      } catch (error) {
        if (outgoing.destroyed) return
        vite.ssrFixStacktrace(error as Error)
        console.error(error)
        if (!outgoing.headersSent) outgoing.statusCode = 500
        outgoing.end(outgoing.headersSent ? undefined : String(error))
      }
    })
  })
  const vite = await createServer({ root, server: { middlewareMode: true, ws: { server } }, appType: "custom", logLevel: "error" })
  try {
    await new Promise<void>((listen, reject) => {
      server.once("error", reject)
      server.listen(port, () => {
        server.off("error", reject)
        listen()
      })
    })
  } catch (error) {
    await vite.close()
    throw error
  }
  return {
    port: (server.address() as AddressInfo).port,
    close: () => Promise.all([
      new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())),
      vite.close(),
    ]).then(() => undefined),
  }
}
