import { existsSync, realpathSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { normalizePath, type Plugin, type PluginOption } from "vite"
import { marked } from "../server/document/Shell"
import { Option, Result } from "effect"
import type { DispatchOptions } from "../host/Dispatch"
import type { RouterPluginOptions } from "./index"
import {
  clientModule,
  clientPath,
  fetchMain,
  nodeMain,
  serverModule,
  serverPath,
  shell,
  staticLocation,
} from "./Entries"
import { bridgeRefused, localHost } from "./ActionTimings"
import { listenForClientDefects } from "./ClientDefects"
import { loadBridge } from "./DevtoolsBridge"
import { prerender, staticPreview } from "./Prerender"
import { generatedEntry, syncActions } from "./Sync"
import { siteOrigin, type SitemapOptions } from "./Sitemap"

/**
 * The plugin's options, by `output`: each output takes only the options it uses, so a
 * combination the plugin cannot build (a static site on the Cloudflare adapter, a
 * prerender list for a server) does not type-check.
 *
 * @since 0.1.0
 * @category Hosting
 */
export type AdeptusOptions = ServerOutput | StaticOutput | SpaOutput

/** A server-rendered app: the default. */
export interface ServerOutput extends CommonOptions {
  readonly output?: "server"
  /** The Cloudflare or Alchemy plugin builds and serves its own Worker environment. */
  readonly adapter?: "node" | "fetch" | "cloudflare"
  /** The browser adopts the server's HTML: always, for a server. */
  readonly hydrate?: true
  /** Use the application's own HTTP host, keeping the two Vite build environments. */
  readonly customHost?: boolean
  /** A fresh nonce for each document's scripts (on by default). */
  readonly scriptNonce?: boolean
  readonly prerender?: never
  readonly sitemap?: never
}

/** Pages written at build time. Static HTML has no client script unless `hydrate` is set. */
export interface StaticOutput extends CommonOptions {
  readonly output: "static"
  /** Public URLs for a static site. Defaults to pagePaths or all literal paths of the app. */
  readonly prerender?: readonly string[]
  /** Write `sitemap.xml` of the prerendered pages and, unless `public/` has one, a
   * `robots.txt` pointing to it. `origin` is the site's public origin. */
  readonly sitemap?: SitemapOptions
  readonly hydrate?: boolean
  readonly adapter?: never
  readonly customHost?: never
  readonly scriptNonce?: never
}

/** A browser-only app: the browser draws every page. */
export interface SpaOutput extends CommonOptions {
  readonly output: "spa"
  readonly hydrate?: true
  readonly adapter?: never
  readonly customHost?: never
  readonly scriptNonce?: never
  readonly prerender?: never
  readonly sitemap?: never
}

interface CommonOptions extends DispatchOptions {
  /** Opt into action timings only on a private loopback dev server. */
  readonly devtools?:
    | boolean
    | {
        readonly actions?: boolean
        readonly queries?: boolean
        /** Server-only bearer token for headless sessions. Never use a VITE_ variable. */
        readonly headless?: { readonly token: string } | undefined
        /** Serve the devtools bridge and MCP endpoint to other machines when Vite listens
         * beyond loopback (`--host`). Anyone who reaches the dev server can then read and
         * drive the app. Off by default: only loopback connections from this machine. */
        readonly remoteBridge?: boolean
      }
  /** Only serve endpoints in development, allowing Vite to handle documents. */
  readonly spaDev?: boolean
}

/** Every way Vite may write a project's root in a module id: as configured, as its real
 * path (a symlink resolved; on Windows, the native call also expands an 8.3 short name
 * such as RUNNER~1), and on Windows with either case of drive letter. */
const spellingsOf = (root: string): ReadonlyArray<string> => {
  const real = (resolveReal: (path: string) => string) => (existsSync(root) ? [normalizePath(resolveReal(root))] : [])
  const written = [root, ...real(realpathSync), ...real(realpathSync.native)]
  const drives = written.flatMap((path) =>
    /^[A-Za-z]:\//.test(path)
      ? [path.charAt(0).toUpperCase() + path.slice(1), path.charAt(0).toLowerCase() + path.slice(1)]
      : [path],
  )
  return Array.from(new Set(drives))
}

export function applicationPlugins(
  options: AdeptusOptions,
  routerPlugin: (options: RouterPluginOptions) => Plugin[],
): PluginOption[] {
  const output = options.output ?? "server"
  const staticSite = output === "static"
  const spa = output === "spa"
  const worker = options.adapter === "cloudflare" || process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED === "1"
  const hydrate = options.hydrate ?? !staticSite
  const nonce = output === "server" && (options.scriptNonce ?? true)
  if (worker && output !== "server")
    throw new Error("The Cloudflare adapter requires server output. Publish static or SPA assets directly.")
  if (options.prerender && !staticSite) throw new Error("prerender requires output: 'static'")
  if (options.sitemap && !staticSite) throw new Error("sitemap requires output: 'static'")
  const site = Option.map(Option.fromUndefinedOr(options.sitemap), siteOrigin)
  if (!hydrate && !staticSite) throw new Error("hydrate: false requires output: 'static'")
  const clientDir = output === "server" ? "dist/client" : "dist"
  const serverDir = staticSite ? ".vp/adeptus-ssr" : "dist/server"
  let index: string
  let root: string
  // Vite resolves a project's files to their real path (macOS's /var is /private/var),
  // and its virtual modules to the configured root: a file of the project is under either.
  let roots: ReadonlyArray<string> = []
  const isProjectFile = (id: string, path: string) => roots.some((one) => id === one + path)
  // Vite names a build's HTML entry with path.resolve(root, "index.html"): on Windows
  // that has backslashes, where `index` and every other module id have forward slashes.
  const isIndex = (id: string) => normalizePath(id) === index
  let generatedHtml: string | undefined
  let serverEntry = serverPath
  let syncError: Error | undefined
  function selectEntry(sync: boolean) {
    const generated = sync && output === "server" && syncActions(root)
    serverEntry = existsSync(root + "/src/entry.server.ts")
      ? "/src/entry.server.ts"
      : generated
        ? generatedEntry
        : serverPath
    syncError = undefined
  }
  let development = false
  const actionTimings = typeof options.devtools === "object" && options.devtools?.actions === true
  const queryTimings = typeof options.devtools === "object" && options.devtools?.queries === true
  const remoteBridge = typeof options.devtools === "object" && options.devtools?.remoteBridge === true
  let unitTest = false
  // Only the dev server's own host answers a form with its timings, and only its loopback requests ask.
  const serverTimings = () => development && output === "server" && !worker && !options.customHost
  const loadTemplate = async () => generatedHtml ?? readFile(index, "utf8")
  const server: RouterPluginOptions = {
    actionTimings,
    queryTimings,
    ...(options.apiPrefixes && { apiPrefixes: options.apiPrefixes }),
    loadTemplate,
    get serverEntry() {
      if (syncError) throw syncError
      return serverEntry
    },
    get ssr() {
      return !(options.spaDev && development)
    },
    previewTemplate: clientDir + "/index.html",
    previewServerEntry: serverDir + "/entry.server.js",
  }
  const plugin: Plugin = {
    name: "adeptus",
    enforce: "pre",
    config(config, env) {
      root = normalizePath(resolve(config.root ?? "."))
      roots = spellingsOf(root)
      index = root + "/index.html"
      const client = existsSync(root + "/src/entry.client.ts") ? "/src/entry.client.ts" : clientPath
      development = env.command === "serve" && !env.isPreview
      selectEntry(!env.isPreview)
      // Vitest's simulated DOM suite can share fixtures with the server.
      // Production builds always enforce the browser boundary.
      unitTest = development && env.mode === "test" && !!process.env.VITEST
      generatedHtml = existsSync(index)
        ? undefined
        : shell(hydrate ? client : undefined, existsSync(root + "/src/style.css"), !spa)
      const html = env.command === "build" && nonce ? { cspNonce: "__ROUTER_NONCE__" } : {}
      // The dependency scanner only reads physical files. Start at the app
      // instead of trying to open the generated client on disk.
      const scanned =
        development && client === clientPath && !config.optimizeDeps?.entries
          ? {
              optimizeDeps: {
                entries: ["src/app.ts"],
                // What the generated client imports: a missing one is found late when the core
                // is linked, and Vite then bundles again and reloads the first page.
                include: [
                  "@adeptus/core",
                  "@adeptus/core/web",
                  "@adeptus/core/web/advanced",
                  ...(options.devtools ? ["@adeptus/devtools"] : []),
                ],
              },
            }
          : {}
      if (worker) return { html, ...scanned }
      if (spa) return { appType: "spa", ...scanned }
      const input = root + serverEntry
      return {
        html,
        ...scanned,
        appType: options.spaDev && development && !config.server?.middlewareMode ? "spa" : "custom",
        build: { outDir: clientDir },
        environments: {
          client: { build: { outDir: clientDir } },
          ssr: {
            build: {
              ssr: true,
              copyPublicDir: false,
              outDir: serverDir,
              rolldownOptions: { input: { "entry.server": input }, output: { entryFileNames: "[name].js" } },
            },
          },
        },
        builder: {
          async buildApp(builder) {
            const environment = (name: "client" | "ssr") => {
              const configured = builder.environments[name]
              if (!configured)
                throw new Error("Adeptus configures the " + name + " environment, but Vite's builder has none.")
              return configured
            }
            const client = environment("client")
            const ssr = environment("ssr")
            await builder.build(client)
            await builder.build(ssr)
            const serverRoot = resolve(root, ssr.config.build.outDir)
            if (staticSite) {
              await prerender(
                resolve(root, client.config.build.outDir),
                resolve(serverRoot, "entry.server.js"),
                options.prerender,
                hydrate,
                site,
              )
            } else if (options.adapter === "fetch") {
              const template = await readFile(resolve(root, client.config.build.outDir, "index.html"), "utf8")
              await writeFile(resolve(serverRoot, "fetch.mjs"), fetchMain(template, options.apiPrefixes))
            } else if (!options.customHost) {
              await writeFile(resolve(serverRoot, "start.mjs"), nodeMain(options.apiPrefixes))
            }
          },
        },
      }
    },
    configResolved(config) {
      if (
        worker &&
        !config.plugins.some((plugin) => /^(?:vite-plugin-cloudflare|distilled-cloudflare)(?:$|:)/.test(plugin.name))
      ) {
        throw new Error(
          "The Cloudflare adapter needs a Worker environment. Run through Alchemy or add cloudflare() to the Vite plugins.",
        )
      }
    },
    resolveId(id) {
      if (
        !unitTest &&
        this.environment.name === "client" &&
        /^@adeptus\/core\/(?:server|node|worker|vite)(?:\/|$)/.test(id)
      ) {
        this.error("Adeptus cannot import " + id + " into the browser. Move this import to src/entry.server.ts.")
      }
      if (id === clientPath || id === serverPath) return root + id
      if (id === root + serverPath || id === root + clientPath) return id
      // The id of a file on disk, as Vite would resolve one: with forward slashes.
      if (generatedHtml && isIndex(id)) return index
    },
    load(id) {
      if (isIndex(id)) return generatedHtml
      if (id === root + clientPath)
        return clientModule(
          !spa,
          development && !!options.devtools,
          actionTimings && serverTimings(),
          queryTimings && serverTimings(),
        )
      // A server answers native forms: one of a page with no binding would answer 404.
      if (id === root + serverPath)
        return serverModule(
          nonce && !development,
          staticSite && !development,
          staticSite && !options.prerender,
          output === "server",
          actionTimings && serverTimings(),
          queryTimings && serverTimings(),
        )
    },
    transform(source, id) {
      // The command decides the nonce, as the build marks the shell's scripts for one: never
      // NODE_ENV or the mode, which a build run with NODE_ENV=development would turn off.
      if (isProjectFile(id, generatedEntry) && this.environment.name !== "client") {
        return source
          .replace("scriptNonce: import.meta.env.PROD", "scriptNonce: " + String(nonce && !development))
          .replace("actionTimings: false", "actionTimings: " + String(actionTimings && serverTimings()))
          .replace("queryTimings: false", "queryTimings: " + String(queryTimings && serverTimings()))
      }
      if (this.environment.name !== "client" || unitTest) return
      const path = id.replace(/\?.*$/s, "")
      if (
        /(?:\.server\.[cm]?[jt]sx?$|\/src\/server\/)/.test(path) ||
        /\/@adeptus\/core\/dist\/(?:server|node|worker|vite)(?:\.js|\/)/.test(path)
      ) {
        this.error(
          "Adeptus cannot import a server module into the browser: " +
            path +
            ". Move the implementation to src/entry.server.ts and share the query contract.",
        )
      }
      if (
        staticSite &&
        hydrate &&
        !development &&
        (isProjectFile(path, clientPath) || isProjectFile(path, "/src/entry.client.ts"))
      ) {
        return staticLocation + source
      }
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (spa || !ctx.filename.endsWith("/index.html")) return
        if (!hydrate && /<script\b/i.test(html)) {
          throw new Error("Remove scripts from index.html for a static site or enable hydrate: true.")
        }
        const result = marked(html)
        if (Result.isFailure(result))
          throw new Error(
            "Invalid Adeptus shell (" +
              result.failure.reason +
              "). Add <!--router-view--> inside #view and <!--router-tail--> after it.",
          )
      },
    },
    async configureServer(vite) {
      if (hydrate) listenForClientDefects(vite)
      if (output === "server") {
        // Vite already invalidates edits to existing imports. Update the index
        // when the set of modules changes, including the first and last group.
        const refresh = (file: string) => {
          const path = normalizePath(file)
          if (!roots.some((one) => path.startsWith(one + "/src/"))) return
          if (!(
            path.endsWith(".actions.server.ts") ||
            isProjectFile(path, "/src/app.server.ts") ||
            isProjectFile(path, "/src/entry.server.ts")
          ))
            return
          try {
            selectEntry(true)
            for (const environment of Object.values(vite.environments)) {
              if (environment.name === "client") continue
              const graph = environment.moduleGraph
              for (const id of [generatedEntry, "/src/.adeptus/actions.server.ts"]) {
                for (const one of roots) {
                  const node = graph.getModuleById(one + id)
                  if (node) graph.invalidateModule(node)
                }
              }
            }
          } catch (error) {
            syncError = error instanceof Error ? error : new Error(String(error))
            vite.config.logger.error(syncError.message)
          }
        }
        vite.watcher.on("add", refresh).on("unlink", refresh)
      }
      if (options.devtools) {
        if ((actionTimings || queryTimings) && !localHost(vite.config.server.host)) {
          throw new Error(
            "Server timings require a private loopback Vite server. Use localhost or disable devtools.actions and devtools.queries.",
          )
        }
        // The bridge and the MCP endpoint read and drive the app: only this machine's
        // browser and tools reach them, whatever host Vite listens on, unless opted in.
        if (!remoteBridge)
          vite.middlewares.use((req, res, next) => {
            if (bridgeRefused(req)) {
              res.writeHead(403, { "cache-control": "no-store" }).end()
              return
            }
            next()
          })
        const bridge = await loadBridge()
        bridge.attachDevtoolsBridge(
          vite,
          typeof options.devtools === "object" ? { headless: options.devtools.headless } : {},
        )
      }
      if (generatedHtml && (spa || options.spaDev || worker)) {
        const install = () =>
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url || (req.method !== "GET" && req.method !== "HEAD")) return next()
            const path = new URL(req.url, "http://localhost").pathname
            if (
              worker
                ? path !== "/index.html"
                : path !== "/index.html" &&
                  (/(?:^\/(?:@|__adeptus\/|src\/|node_modules\/)|\.\w+$)/.test(path) ||
                    !/text\/html|\*\/\*/.test(req.headers.accept ?? "*/*"))
            )
              return next()
            try {
              const html = await vite.transformIndexHtml(req.url, await loadTemplate())
              res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html)
            } catch (error) {
              next(error)
            }
          })
        // API and form handlers must see requests before the SPA fallback,
        // including fetch() calls with the default */* Accept header.
        if (!worker)
          return () => {
            install()
          }
        install()
      }
    },
    ...(staticSite && { configurePreviewServer: staticPreview }),
  }
  if (spa || worker || options.customHost) return [plugin]
  const hosts = routerPlugin(server)
  return [plugin, ...hosts.map((host) => (staticSite ? { ...host, configurePreviewServer: undefined } : host))]
}
