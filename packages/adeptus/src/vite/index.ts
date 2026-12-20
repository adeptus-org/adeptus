import { existsSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createServer as createHttpServer } from "node:http"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createServer, type Connect, type Plugin, type PluginOption } from "vite"
import { checkPages, dispatch, fileLike, respond, targetFor, type DispatchOptions } from "../host/Dispatch"
import { localHost, unlessEligible } from "./ActionTimings"
import { entryHost } from "./EntryHost"
import { requestOf, send } from "../host/Node"
import { applicationPlugins, type AdeptusOptions } from "./Application"

export type { DispatchOptions, ServerEntry } from "../host/Dispatch"
export type { AdeptusOptions }
export type { ClientCheck } from "./ClientCheck"

/** Application defaults for development, build and preview: the Vite plugins that
 * generate an app's HTML shell, browser entry and server entry from `src/app.ts`, and
 * serve it in `vite dev` and `vite preview`.
 *
 * @example
 * ```ts
 * import { adeptus } from "@adeptus/core/vite"
 * import { defineConfig } from "vite-plus"
 *
 * export default defineConfig({
 *   plugins: [adeptus({ adapter: "node" })],
 * })
 * ```
 *
 * @since 0.1.0
 * @category Hosting
 */
export function adeptus(options: AdeptusOptions = {}): Array<PluginOption> {
  return applicationPlugins(options, routerPlugin)
}

/** Where `startSsr` serves: the Vite project's root, the port and the host.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface SsrOptions extends DispatchOptions {
  /** The Vite project containing index.html and src/entry.server.ts. */
  readonly root: string
  /** Use zero for an available port. */
  readonly port: number
  /** Defaults to every interface. Give the address clients dial, such as `127.0.0.1`:
   * on macOS a listener on every interface can share its port with another process
   * listening on one address, and connections to that address then reach the other. */
  readonly host?: string
}

/** Serve Vite middleware and render document navigations using the project's server entry.
 *
 * @since 0.1.0
 * @category Hosting
 */
export async function startSsr(options: SsrOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const { root, port, host: hostname } = options
  const host = entryHost((): Promise<unknown> => vite.ssrLoadModule("/src/entry.server.ts"), console.error)
  const template = async (url: URL): Promise<string> =>
    vite.transformIndexHtml(url.pathname + url.search, await readFile(resolve(root, "index.html"), "utf8"))
  const server = createHttpServer((incoming, outgoing) => {
    vite.middlewares(incoming, outgoing, async (error?: unknown) => {
      try {
        if (error !== undefined) throw error
        const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? `localhost:${port}`}`)
        const request = unlessEligible(requestOf(incoming, outgoing, url), incoming, false)
        await host.use(async (entry) => {
          checkPages(entry, options)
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
  // Map the entry's stack traces to its source, as the plugin does.
  process.setSourceMapsEnabled(true)
  const vite = await createServer({
    root,
    server: { middlewareMode: true, ws: { server } },
    appType: "custom",
    logLevel: "error",
    // Keep project middleware first, then endpoints, then Vite's static files.
    plugins: [
      {
        name: "router-http-endpoints",
        enforce: "post",
        configureServer(server) {
          server.middlewares.use(middleware({ ...options, ssr: false }, host, template))
        },
      },
    ],
  })
  try {
    await new Promise<void>((listen, reject) => {
      server.once("error", reject)
      server.listen(port, hostname, () => {
        server.off("error", reject)
        listen()
      })
    })
  } catch (error) {
    await vite.close()
    throw error
  }
  const close = () =>
    Promise.all([
      new Promise<void>((done, reject) => server.close((error) => (error ? reject(error) : done()))),
      vite.close(),
    ])
      .then(() => undefined)
      .finally(host.close)
  const address = server.address()
  if (!address || typeof address === "string") {
    await close()
    throw new Error("Expected a listening TCP server")
  }
  return { port: address.port, close }
}

/** Where `routerPlugin` finds the server entry and the HTML shell in development and
 * in `vite preview`, and whether it answers with action timings.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface RouterPluginOptions extends DispatchOptions {
  /** Request timings only on Vite's local development server. */
  readonly actionTimings?: boolean
  readonly queryTimings?: boolean
  /** Module path to the SSR server entry in development (default: `"/src/entry.server.ts"`). */
  readonly serverEntry?: string
  /** Relative path to the built SSR entry in `vite preview` (default: `"dist/server/entry.server.js"`). */
  readonly previewServerEntry?: string
  /** Relative path to the built HTML shell in `vite preview` (default: `"dist/client/index.html"`). */
  readonly previewTemplate?: string
  /** Relative path to the dev HTML shell (default: `"index.html"`). */
  readonly template?: string
  /** Supply the shell from a framework plugin instead of a file. */
  readonly loadTemplate?: () => Promise<string>
  /** Set false to keep Vite's SPA documents while serving APIs and form submissions. */
  readonly ssr?: boolean
}

/** Whether a static directory holds a file at a URL path: such a file wins over a page. */
const staticFile = (directory: string | false) => (pathname: string) => {
  if (directory === false) return false
  try {
    const path = resolve(directory, "." + decodeURIComponent(pathname))
    return path.startsWith(resolve(directory)) && existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

const middleware =
  (
    options: RouterPluginOptions,
    host: ReturnType<typeof entryHost>,
    template: (url: URL) => Promise<string>,
    localDev = false,
    isStaticFile: (pathname: string) => boolean = () => false,
  ): Connect.NextHandleFunction =>
  async (incoming, outgoing, next) => {
    try {
      const protocol = "encrypted" in incoming.socket && incoming.socket.encrypted ? "https" : "http"
      const url = new URL(incoming.url ?? "/", `${protocol}://${incoming.headers.host ?? "localhost"}`)
      // Vite's internal paths never need to load the server entry.
      if (
        /^\/(?:@|src\/|assets\/|node_modules\/|__adeptus\/)/.test(url.pathname) &&
        targetFor(url, incoming.method ?? "GET", incoming.headers.accept ?? null, options) === "pass"
      )
        return next()
      await host.use(async (entry) => {
        checkPages(entry, options)
        const resolved = targetFor(url, incoming.method ?? "GET", incoming.headers.accept ?? null, options, entry)
        // Check declared prefixes before serving a file with the same path.
        if (resolved === "document" && fileLike(url.pathname) && isStaticFile(url.pathname)) return next()
        if (resolved === "pass" || (resolved === "document" && options.ssr === false)) return next()
        const request = unlessEligible(
          requestOf(incoming, outgoing, url),
          incoming,
          localDev && options.actionTimings === true,
          localDev && options.queryTimings === true,
        )
        if (request.signal.aborted) return
        await send(await respond(request, entry, () => template(url), resolved), outgoing, request.signal)
      })
    } catch (error) {
      if (!outgoing.destroyed) next(error)
    }
  }

/** Vite plugin for SSR and HTTP endpoints in both `vite dev` and `vite preview`.
 *
 * @since 0.1.0
 * @category Hosting
 */
export function routerPlugin(options: RouterPluginOptions = {}): Array<Plugin> {
  let dev: ReturnType<typeof entryHost> | undefined
  let preview: ReturnType<typeof entryHost> | undefined

  const ssrPlugin: Plugin = {
    name: "router-ssr",
    configureServer(server) {
      // Vite evaluates the server entry with inline source maps. Node applies them to
      // stack traces, so a logged defect points at the source line, as Vite's own
      // module runner does with its "node" interceptor.
      process.setSourceMapsEnabled(true)
      if (server.config.server.middlewareMode) return
      const path = resolve(server.config.root, options.template ?? "index.html")
      const load = options.loadTemplate ?? (() => readFile(path, "utf8"))
      dev = entryHost(
        () => server.ssrLoadModule(options.serverEntry ?? "/src/entry.server.ts"),
        (error) => server.config.logger.error(String(error)),
      )
      const timings = localHost(server.config.server.host)
      server.middlewares.use(
        middleware(
          options,
          dev,
          async (url) => server.transformIndexHtml(url.pathname + url.search, await load()),
          timings,
          staticFile(server.config.publicDir),
        ),
      )
    },
    closeServer: () => dev?.close(),
    configurePreviewServer(server) {
      const { root, logger } = server.config
      const path = resolve(root, options.previewTemplate ?? "dist/client/index.html")
      const entry = pathToFileURL(resolve(root, options.previewServerEntry ?? "dist/server/entry.server.js")).href
      preview = entryHost(
        () => import(entry),
        (error) => logger.error(String(error)),
      )
      server.middlewares.use(
        middleware(options, preview, () => readFile(path, "utf8"), false, staticFile(dirname(path))),
      )
    },
    closePreviewServer: () => preview?.close(),
  }

  return [ssrPlugin]
}
