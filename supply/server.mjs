import { createHash } from "node:crypto"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { serveArt, sessionCookie, supplyCookies } from "./network.ts"
import { proxyApi } from "./cloud/proxy.ts"
import { supplyApiOrigin } from "./cloud/origin.ts"

const repository = new URL("../", import.meta.url)
const contentTypes = { css: "text/css", js: "text/javascript", webp: "image/webp", png: "image/png", woff2: "font/woff2", svg: "image/svg+xml" }
const text = (message, status) => new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } })

export async function startSupply({ port = 5183, production = false, apiOrigin } = {}) {
  const backend = apiOrigin ? request => proxyApi(request, apiOrigin) : (await import("./backend.ts")).createSupplyBackend()
  const built = new URL("supply/dist/", repository)
  const entry = production ? await import(new URL("server/entry.server.js", built)) : undefined
  const template = await readFile(production ? new URL("client/supply/index.html", built) : new URL("supply/index.html", repository), "utf8")
  let origin
  let vite
  async function handle(incoming, outgoing) {
    const controller = new AbortController()
    outgoing.once("close", () => { if (!outgoing.writableFinished) controller.abort() })
    const path = incoming.url ?? "/"
    // Keep the document origin independent of client-supplied Host headers.
    const url = new URL(origin)
    const address = new URL(path, origin)
    url.pathname = address.pathname
    url.search = address.search
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, String(value))
    const method = incoming.method
    const init = { headers, signal: controller.signal, method }
    if (method !== "GET" && method !== "HEAD") Object.assign(init, { body: Readable.toWeb(incoming), duplex: "half" })
    let request = new Request(url, init)
    let result
    let cookie
    if (url.pathname.startsWith("/api/")) {
      result = await backend(request)
    } else if (method === "GET" && /^\/art\/[a-z0-9-]+\.webp$/.test(url.pathname)) {
      const art = production ? new URL("client" + url.pathname, built) : new URL("supply/public" + url.pathname, repository)
      try { result = await serveArt(request, await readFile(art), apiOrigin ? "real" : "fast") }
      catch (error) { if (error.code !== "ENOENT") throw error; result = text("File not found", 404) }
    } else if (production && (method === "GET" || method === "HEAD") && /^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {
      const type = contentTypes[url.pathname.split(".").at(-1)] ?? "application/octet-stream"
      const gzip = /\bgzip\b/.test(headers.get("accept-encoding") ?? "") && /\.(js|css)$/.test(url.pathname)
      const file = new URL("client" + url.pathname + (gzip ? ".gz" : ""), built)
      try {
        result = new Response(await readFile(file), { headers: { "content-type": type, "vary": "Accept-Encoding",
          "cache-control": "public, max-age=31536000, immutable", ...(gzip && { "content-encoding": "gzip" }) } })
      } catch { result = text("File not found", 404) }
    } else if (method === "POST" && !url.pathname.startsWith("/api/")) {
      const fields = await request.formData()
      const intent = fields.get("intent")
      if (intent !== "add" && intent !== "update") result = text("Unknown action", 400)
      else {
        const changed = await backend(new Request(new URL("/api/cart", origin), {
          method: intent === "add" ? "POST" : "PATCH",
          headers: { cookie: headers.get("cookie") ?? "", "content-type": "application/json" },
          body: JSON.stringify({ ...Object.fromEntries(fields), quantity: Number(fields.get("quantity")) }),
          signal: request.signal,
        }))
        cookie = changed.headers.get("set-cookie")
        result = changed.ok ? new Response(null, { status: 303, headers: { location: "/cart" } }) : changed
      }
    } else if (method === "GET" || method === "HEAD") {
      if (!/text\/html|\*\/\*/.test(headers.get("accept") ?? "*/*") || /\.[a-z0-9]+$/i.test(url.pathname)) result = text("Not found", 404)
      else {
        const existing = supplyCookies(headers.get("cookie") ?? "")
        cookie = sessionCookie(existing)
        if (cookie) headers.set("cookie", [cookie.split(";")[0], existing].filter(Boolean).join("; "))
        request = new Request(url, { headers, signal: controller.signal })
        const html = vite ? await vite.transformIndexHtml(url.pathname, template) : template
        const { render } = entry ?? await vite.ssrLoadModule("/supply/entry.server.ts")
        // An opaque cache namespace for hydration, distinct from the credential accepted by the API.
        const session = createHash("sha256").update(headers.get("cookie") ?? "").digest("hex")
        result = await render(request, html, session, apiOrigin)
      }
    } else result = text("Method not allowed", 405)
    if (controller.signal.aborted) return
    outgoing.statusCode = result.status
    for (const [name, value] of result.headers) {
      if (name === "set-cookie") continue
      if (name === "location" && value.startsWith(origin + "/")) outgoing.setHeader(name, value.slice(origin.length))
      else outgoing.setHeader(name, value)
    }
    const setCookies = result.headers.getSetCookie()
    if (setCookies.length) outgoing.setHeader("set-cookie", setCookies)
    if (cookie) outgoing.setHeader("set-cookie", cookie)
    if (!result.body || method === "HEAD") { await result.body?.cancel(); outgoing.end(); return }
    await pipeline(Readable.fromWeb(result.body), outgoing, { signal: controller.signal })
  }
  const server = createServer((req, res) => {
    const serve = () => handle(req, res).catch(error => {
      if (res.destroyed) return
      console.error(error)
      if (!res.headersSent) res.writeHead(500)
      res.end("Unable to serve this request.")
    })
    if (vite && !/^\/(api|art)\//.test(req.url ?? "")) vite.middlewares(req, res, serve)
    else void serve()
  })
  if (!production) {
    const { createServer } = await import("vite")
    vite = await createServer({ configFile: fileURLToPath(new URL("supply/vite.config.ts", repository)),
      root: fileURLToPath(repository), server: { middlewareMode: true, hmr: { server } }, appType: "custom", logLevel: "error" })
  }
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve))
  origin = "http://127.0.0.1:" + server.address().port
  return { origin, async close() { await vite?.close(); await new Promise(resolve => server.close(resolve)) } }
}

if (import.meta.main) {
  const apiOrigin = process.env.SUPPLY_LOCAL_API === "1" ? undefined : process.env.SUPPLY_API_ORIGIN || supplyApiOrigin
  const { origin } = await startSupply({ port: Number(process.env.PORT ?? 5183), production: process.argv.includes("--production"), apiOrigin })
  console.log("Switchyard Supply is running at " + origin + " with API " + (apiOrigin || origin))
}
