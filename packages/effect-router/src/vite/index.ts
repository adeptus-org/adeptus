import { readFile } from "node:fs/promises"
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http"
import { resolve } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { pathToFileURL } from "node:url"
import { createServer, type Plugin, type PluginOption } from "vite"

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
  const method = incoming.method ?? "GET"
  const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(incoming)
  if (body && !(body instanceof ReadableStream)) throw new TypeError("Expected a Web request stream")
  const init = {
    method, headers, signal: controller.signal,
    ...(body ? { body, duplex: "half" } : {}),
  }
  return new Request(url, init)
}

/** Send the renderer's response with backpressure and abort its stream on disconnect. */
export async function send(response: Response, outgoing: ServerResponse, signal: AbortSignal): Promise<void> {
  // A client can leave while a slow endpoint is still producing its response.
  // Release the body without starting a pipeline on a closed socket.
  if (signal.aborted || outgoing.destroyed) {
    await response.body?.cancel()
    return
  }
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

/** Server entry shared by local development and production Node hosts. */
export interface ServerEntry {
  readonly render: (request: Request, template: string) => Response | Promise<Response>
  readonly handleRequest?: (request: Request, template: () => Promise<string>) =>
    Response | undefined | Promise<Response | undefined>
}

/** The dynamic module boundary is shared by dev, preview and middleware mode. */
const isServerEntry = (value: unknown): value is ServerEntry =>
  typeof value === "object" && value !== null && "render" in value && typeof value.render === "function"
  && (!("handleRequest" in value) || value.handleRequest === undefined || typeof value.handleRequest === "function")

const serverModule = (value: unknown): ServerEntry => {
  if (!isServerEntry(value)) throw new TypeError("A server entry must export render and may export a handleRequest function")
  return value
}

/** Dispatch application endpoints first. Load the HTML shell only if the response needs it. */
export async function dispatch(request: Request, entry: ServerEntry, template: () => Promise<string>): Promise<Response> {
  const handled = await entry.handleRequest?.(request, template)
  if (handled) return handled
  if ((request.method !== "GET" && request.method !== "HEAD") ||
    !/text\/html|\*\/\*/i.test(request.headers.get("accept") ?? "*/*")) {
    return new Response(null, { status: 404 })
  }
  return entry.render(request, await template())
}

/** Serve Vite middleware and render document navigations using the project's server entry. */
export async function startSsr({ root, port }: SsrOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createHttpServer((incoming, outgoing) => {
    vite.middlewares(incoming, outgoing, async () => {
      try {
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
        const request = requestOf(incoming, outgoing, url)
        const template = async () => vite.transformIndexHtml(url.pathname, await readFile(resolve(root, "index.html"), "utf8"))
        const entry = serverModule(await vite.ssrLoadModule("/src/entry.server.ts"))
        if (request.signal.aborted) return
        const response = await dispatch(request, entry, template)
        await send(response, outgoing, request.signal)
      } catch (error) {
        if (outgoing.destroyed) return
        if (error instanceof Error) vite.ssrFixStacktrace(error)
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
  const close = () => Promise.all([
    new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())),
    vite.close(),
  ]).then(() => undefined)
  const address = server.address()
  if (!address || typeof address === "string") {
    await close()
    throw new Error("Expected a listening TCP server")
  }
  return { port: address.port, close }
}

export interface RouterPluginOptions {
  /** Module path to the SSR server entry in development (default: `"/src/entry.server.ts"`). */
  readonly serverEntry?: string
  /** Relative path to the built SSR entry in `vite preview` (default: `"dist/server/entry.server.js"`). */
  readonly previewServerEntry?: string
  /** Relative path to the built HTML shell in `vite preview` (default: `"dist/client/index.html"`). */
  readonly previewTemplate?: string
  /** Relative path to the dev HTML shell (default: `"index.html"`). */
  readonly template?: string
  /** Optional filter for requests the plugin should dispatch to `entry.server.ts`. */
  readonly shouldHandle?: (url: URL, method: string, accept: string) => boolean
}

const isInternalAsset = (pathname: string): boolean =>
  pathname.startsWith("/@") ||
  pathname.startsWith("/src/") ||
  pathname.startsWith("/assets/") ||
  pathname.startsWith("/node_modules/") ||
  /\.[a-z0-9]+$/i.test(pathname)

/**
 * Vite plugin for SSR and data endpoints in both `vite dev` and `vite preview`.
 */
export function routerPlugin(options: RouterPluginOptions = {}): Array<PluginOption> {
  const serverEntry = options.serverEntry ?? "/src/entry.server.ts"
  const previewServerEntry = options.previewServerEntry ?? "dist/server/entry.server.js"
  const previewTemplate = options.previewTemplate ?? "dist/client/index.html"
  const devTemplate = options.template ?? "index.html"
  const shouldHandle = options.shouldHandle ?? ((url, method, accept) => {
    if (isInternalAsset(url.pathname)) return false
    if (url.pathname.startsWith("/_data/")) return true
    if (method !== "GET" && method !== "HEAD") return true
    return /text\/html|\*\/\*/i.test(accept)
  })

  const ssrPlugin: Plugin = {
    name: "router-ssr",
    configureServer(server) {
      if (server.config.server.middlewareMode) return
      const root = server.config.root
      server.middlewares.use(async (incoming, outgoing, next) => {
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`)
        const method = incoming.method ?? "GET"
        const accept = incoming.headers.accept ?? ""
        if (!shouldHandle(url, method, accept)) return next()
        try {
          const entry = serverModule(await server.ssrLoadModule(serverEntry))
          const request = requestOf(incoming, outgoing, url)
          const template = async () =>
            server.transformIndexHtml(url.pathname + url.search, await readFile(resolve(root, devTemplate), "utf8"))
          const handled = await entry.handleRequest?.(request, template)
          if (handled) {
            await send(handled, outgoing, request.signal)
            return
          }
          if ((method !== "GET" && method !== "HEAD") || !/text\/html/i.test(accept)) return next()
          const response = await entry.render(request, await template())
          await send(response, outgoing, request.signal)
        } catch (error) {
          if (!outgoing.destroyed) next(error)
        }
      })
    },
    configurePreviewServer(server) {
      const root = server.config.root
      const entryPromise = import(pathToFileURL(resolve(root, previewServerEntry)).href).then(serverModule)
      const template = () => readFile(resolve(root, previewTemplate), "utf8")
      server.middlewares.use(async (incoming, outgoing, next) => {
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`)
        if (url.pathname.startsWith("/assets/")) return next()
        try {
          const request = requestOf(incoming, outgoing, url)
          await send(await dispatch(request, await entryPromise, template), outgoing, request.signal)
        } catch (error) {
          if (!outgoing.destroyed) next(error)
        }
      })
    },
  }

  return [ssrPlugin]
}
