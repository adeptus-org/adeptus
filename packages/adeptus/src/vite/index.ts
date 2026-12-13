import { readFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createServer, type Connect, type Plugin, type PluginOption } from "vite"
import { dispatch, respond, targetFor, type DispatchOptions } from "./Dispatch"
import { entryHost } from "./EntryHost"
import { requestOf, send } from "./Node"

export { dispatch, type DispatchOptions, type ServerEntry } from "./Dispatch"
export { requestOf, send } from "./Node"

export interface SsrOptions extends DispatchOptions {
  /** The Vite project containing index.html and src/entry.server.ts. */
  readonly root: string
  readonly port: number
}

/** Serve Vite middleware and render document navigations using the project's server entry. */
export async function startSsr(options: SsrOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const { root, port } = options
  const host = entryHost((): Promise<unknown> => vite.ssrLoadModule("/src/entry.server.ts"), console.error)
  const template = async (url: URL): Promise<string> =>
    vite.transformIndexHtml(url.pathname + url.search, await readFile(resolve(root, "index.html"), "utf8"))
  const server = createHttpServer((incoming, outgoing) => {
    vite.middlewares(incoming, outgoing, async (error?: unknown) => {
      try {
        if (error !== undefined) throw error
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
        const request = requestOf(incoming, outgoing, url)
        await host.use(async entry => {
          if (request.signal.aborted) return
          await send(await dispatch(request, entry, () => template(url), options), outgoing, request.signal)
        })
      } catch (error) {
        if (outgoing.destroyed) return
        if (error instanceof Error) vite.ssrFixStacktrace(error)
        console.error(error)
        if (!outgoing.headersSent) outgoing.statusCode = 500
        outgoing.end(outgoing.headersSent ? undefined : String(error))
      }
    })
  })
  const vite = await createServer({
    root, server: { middlewareMode: true, ws: { server } }, appType: "custom", logLevel: "error",
    // Keep project middleware first, then endpoints, then Vite's static files.
    plugins: [{
      name: "router-http-endpoints",
      enforce: "post",
      configureServer(server) {
        server.middlewares.use(middleware({ ...options, ssr: false }, host, template))
      },
    }],
  })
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
  ]).then(() => undefined).finally(host.close)
  const address = server.address()
  if (!address || typeof address === "string") {
    await close()
    throw new Error("Expected a listening TCP server")
  }
  return { port: address.port, close }
}

export interface RouterPluginOptions extends DispatchOptions {
  /** Module path to the SSR server entry in development (default: `"/src/entry.server.ts"`). */
  readonly serverEntry?: string
  /** Relative path to the built SSR entry in `vite preview` (default: `"dist/server/entry.server.js"`). */
  readonly previewServerEntry?: string
  /** Relative path to the built HTML shell in `vite preview` (default: `"dist/client/index.html"`). */
  readonly previewTemplate?: string
  /** Relative path to the dev HTML shell (default: `"index.html"`). */
  readonly template?: string
  /** Set false to keep Vite's SPA documents while serving APIs and form submissions. */
  readonly ssr?: boolean
}

const middleware = (
  options: RouterPluginOptions,
  host: ReturnType<typeof entryHost>,
  template: (url: URL) => Promise<string>,
): Connect.NextHandleFunction => async (incoming, outgoing, next) => {
  try {
    const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`)
    const target = targetFor(url, incoming.method ?? "GET", incoming.headers.accept ?? null, options)
    if (target === "pass" || (target === "document" && options.ssr === false)) return next()
    const request = requestOf(incoming, outgoing, url)
    await host.use(async entry => {
      if (request.signal.aborted) return
      const response = await respond(request, entry, () => template(url), target)
      await send(response, outgoing, request.signal)
    })
  } catch (error) {
    if (!outgoing.destroyed) next(error)
  }
}

/** Vite plugin for SSR and HTTP endpoints in both `vite dev` and `vite preview`. */
export function routerPlugin(options: RouterPluginOptions = {}): Array<PluginOption> {
  let dev: ReturnType<typeof entryHost> | undefined
  let preview: ReturnType<typeof entryHost> | undefined

  const ssrPlugin: Plugin = {
    name: "router-ssr",
    configureServer(server) {
      if (server.config.server.middlewareMode) return
      const path = resolve(server.config.root, options.template ?? "index.html")
      dev = entryHost(() => server.ssrLoadModule(options.serverEntry ?? "/src/entry.server.ts"), error => server.config.logger.error(String(error)))
      server.middlewares.use(middleware(options, dev, async url =>
        server.transformIndexHtml(url.pathname + url.search, await readFile(path, "utf8"))))
    },
    closeServer: () => dev?.close(),
    configurePreviewServer(server) {
      const { root, logger } = server.config
      const path = resolve(root, options.previewTemplate ?? "dist/client/index.html")
      const entry = pathToFileURL(resolve(root, options.previewServerEntry ?? "dist/server/entry.server.js")).href
      preview = entryHost(() => import(entry), error => logger.error(String(error)))
      server.middlewares.use(middleware(options, preview, () => readFile(path, "utf8")))
    },
    closePreviewServer: () => preview?.close(),
  }

  return [ssrPlugin]
}
