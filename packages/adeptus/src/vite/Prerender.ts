import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { Option, Schema } from "effect"
import type { PreviewServerHook } from "vite"
import { directivesOf } from "../core/cache/Freshness"
import { serverModule } from "../host/Dispatch"
import { robotsOf, sitemapOf } from "./Sitemap"

const pageState = /*#__PURE__*/ Schema.decodeUnknownSync(
  /*#__PURE__*/ Schema.fromJsonString(
    /*#__PURE__*/ Schema.Struct({
      identity: Schema.String,
      rendered: Schema.Boolean,
      screen: Schema.String,
      pending: /*#__PURE__*/ Schema.Array(Schema.Unknown),
    }),
  ),
)
const payload = /<script type="application\/json" id="router-state"[^>]*>([^<]*)<\/script>/
const origin = "http://prerender.local"

function fileFor(pathname: string): string {
  if (pathname === "/") return "index.html"
  if (!pathname.startsWith("/") || pathname.includes("//") || /[?#\\]/.test(pathname)) {
    throw new Error("Expected an absolute pathname, received " + pathname)
  }
  const segments = pathname.replace(/\/$/, "").slice(1).split("/").map(decodeURIComponent)
  for (const part of segments) {
    if (!part || part === "." || part === ".." || /[\\/:\0]/.test(part)) {
      throw new Error("Invalid static path " + pathname)
    }
  }
  return join(...segments, "index.html")
}

function documentFor(pathname: string, html: string, hydrate: boolean, missing: boolean) {
  const match = payload.exec(html)
  if (!match) throw new Error("Missing Adeptus document payload for " + pathname)
  const state = pageState(match[1])
  if (state.identity) throw new Error("Cannot publish a session-specific page at " + pathname)
  if (!state.rendered || state.screen !== (missing ? "NotFound" : "Ready")) {
    throw new Error(
      "Cannot prerender " +
        pathname +
        " (" +
        state.screen +
        "). Each loader in the branch needs a public query or ssr: true and load.success.",
    )
  }
  if (hydrate) {
    // A directory host may serve /trail as /trail/ or /trail/index.html.
    // Record the actual route before the async client script can run.
    if (missing) return html
    const path = encodeURIComponent(new URL(pathname, origin).pathname)
    return html.replace(/<html\b/i, (tag) => tag + ' data-adeptus-static="' + path + '"')
  }
  if (state.pending.length)
    throw new Error("Deferred data at " + pathname + " requires hydration or a blocking loader.")
  return html.replace(match[0], "")
}

/** The sitemap of the pages written, and a robots.txt pointing to it unless the app
 * ships its own in `public/`. A sitemap of its own there is a conflict: the build stops. */
async function writeSitemap(directory: string, site: string, paths: ReadonlyArray<string>) {
  if (existsSync(join(directory, "sitemap.xml"))) {
    throw new Error("public/sitemap.xml conflicts with the sitemap option: remove one of them.")
  }
  await writeFile(join(directory, "sitemap.xml"), sitemapOf(site, paths), { flag: "wx" })
  if (!existsSync(join(directory, "robots.txt")))
    await writeFile(join(directory, "robots.txt"), robotsOf(site), { flag: "wx" })
}

/** Build public documents only after both environments have finished. */
export async function prerender(
  directory: string,
  entryFile: string,
  paths: readonly string[] | undefined,
  hydrate: boolean,
  siteOrigin: Option.Option<string>,
) {
  const source = await import(pathToFileURL(entryFile).href + "?build=" + crypto.randomUUID())
  const entry = serverModule(source)
  try {
    const listed = paths ?? Schema.decodeUnknownSync(Schema.Array(Schema.String))(source.pagePaths)
    if (!listed.includes("/")) throw new Error("Static sites must include / in pagePaths or prerender.")
    const shell = await readFile(join(directory, "index.html"), "utf8")
    const outputs = new Set<string>()
    for (const pathname of [...listed, "/404.html"]) {
      const missing = pathname === "/404.html"
      const file = missing ? "404.html" : fileFor(pathname)
      if (outputs.has(file)) throw new Error("Multiple static URLs target " + file)
      outputs.add(file)
      const response = await entry.render(new Request(new URL(pathname, origin)), shell)
      const html = await response.text()
      const policy = directivesOf(response.headers.get("cache-control") ?? "")
      if (
        response.status !== (missing ? 404 : 200) ||
        response.headers.has("set-cookie") ||
        response.headers.get("content-security-policy")?.includes("nonce-")
      ) {
        throw new Error(
          "Cannot publish " +
            pathname +
            " (HTTP " +
            response.status +
            "). Check errors logged above, redirects, request-specific cookies and nonces.",
        )
      }
      if (
        policy.has("private") ||
        policy.has("no-store") ||
        /(?:^|,)\s*(?:cookie|authorization|\*)\s*(?:,|$)/i.test(response.headers.get("vary") ?? "")
      ) {
        throw new Error(
          "Cannot publish a private response at " +
            pathname +
            ". Static pages require public reads and a public cache policy in custom server entries.",
        )
      }
      const document = documentFor(pathname, html, hydrate, missing)
      const destination = join(directory, file)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, document, { flag: file === "index.html" ? "w" : "wx" })
    }
    if (Option.isSome(siteOrigin)) await writeSitemap(directory, siteOrigin.value, listed)
  } finally {
    await entry.dispose?.()
  }
}

export const staticPreview: PreviewServerHook = (server) => {
  const directory = resolve(server.config.root, server.config.build.outDir)
  server.middlewares.use((req, _res, next) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    if (url.pathname.endsWith("/") || !/\.[^/]+$/.test(url.pathname)) {
      req.url = url.pathname.replace(/\/$/, "") + "/index.html" + url.search
    }
    next()
  })
  return () => {
    server.middlewares.use((req, res, next) => {
      if (!/text\/html|\*\/\*/.test(req.headers.accept ?? "*/*")) return next()
      void readFile(join(directory, "404.html")).then(
        (html) => res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end(html),
        next,
      )
    })
  }
}
