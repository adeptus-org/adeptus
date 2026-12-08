import { addCookie, proxyApi, responseCookies } from "../proxy.ts"
import { render } from "../../entry.server"
import { networkSettings, serveArt, sessionCookie, supplyCookies } from "../../network.ts"

interface StorefrontEnv {
  ASSETS: { fetch(request: Request): Promise<Response> }
  API_ORIGIN: string
}

function problem(message: string, status: number) {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } })
}

async function submitCart(request: Request, apiOrigin: string) {
  let fields: FormData
  try { fields = await request.formData() }
  catch (error) {
    request.signal.throwIfAborted()
    if (!(error instanceof TypeError)) throw error
    return problem("Invalid form data", 400)
  }
  const intent = fields.get("intent")
  if (intent !== "add" && intent !== "update") return problem("Unknown action", 400)
  const changed = await proxyApi(new Request(new URL("/api/cart", request.url), {
    method: intent === "add" ? "POST" : "PATCH",
    headers: { "content-type": "application/json", cookie: request.headers.get("cookie") ?? "" },
    body: JSON.stringify({ ...Object.fromEntries(fields), quantity: Number(fields.get("quantity")) }),
    signal: request.signal,
  }), apiOrigin)
  if (!changed.ok) return changed
  await changed.body?.cancel()
  const headers = new Headers({ location: "/cart", "cache-control": "private, no-store" })
  for (const cookie of responseCookies(changed.headers)) headers.append("set-cookie", cookie)
  return new Response(null, { status: 303, headers })
}

async function art(request: Request, env: StorefrontEnv) {
  const settings = networkSettings(request.headers.get("cookie") ?? "", "real")
  if (settings.images && settings.profile !== "real") {
    const asset = await env.ASSETS.fetch(new Request(request.url, { signal: request.signal }))
    if (!asset.ok) return request.method === "HEAD" ? new Response(null, asset) : asset
    return serveArt(request, new Uint8Array(await asset.arrayBuffer()), "real")
  }
  const asset = await env.ASSETS.fetch(request)
  const response = new Response(asset.body, asset)
  response.headers.set("cache-control", "private, no-store")
  response.headers.append("vary", "Cookie")
  return response
}

async function document(request: Request, url: URL, env: StorefrontEnv) {
  const asset = await env.ASSETS.fetch(new Request(new URL("/supply/index.html", url), { signal: request.signal }))
  if (asset.status !== 200) throw new Error("Storefront HTML template unavailable (HTTP " + asset.status + ")")
  let cookies = supplyCookies(request.headers.get("cookie") ?? "")
  const fresh = sessionCookie(cookies)
  if (fresh) {
    const retained = cookies.split("; ").filter(part => part && !part.startsWith("sy_bag="))
    cookies = [fresh.split(";", 1)[0], ...retained].join("; ")
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cookies))
  const namespace = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
  const headers = new Headers(request.headers)
  headers.set("cookie", cookies)
  const page = await render(new Request(url, { headers, signal: request.signal }), await asset.text(), namespace, env.API_ORIGIN)
  const reply = new Headers(page.headers)
  reply.set("cache-control", "private, no-store")
  if (fresh) addCookie(reply, fresh, url)
  if (request.method === "HEAD") await page.body?.cancel()
  return new Response(request.method === "HEAD" ? null : page.body, { status: page.status, headers: reply })
}

export default {
  async fetch(request: Request, env: StorefrontEnv) {
    const url = new URL(request.url)
    const read = request.method === "GET" || request.method === "HEAD"
    const origin = request.headers.get("origin")
    if (!read && ((origin !== null && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")) {
      return problem("Cross-origin submission refused", 403)
    }
    if (url.pathname.startsWith("/api/")) {
      return proxyApi(request, env.API_ORIGIN)
    }
    if (!read) return request.method === "POST" ? submitCart(request, env.API_ORIGIN) : problem("Method not allowed", 405)
    if (/^\/art\/[a-z0-9-]+\.webp$/.test(url.pathname)) return art(request, env)
    if (/^\/assets\/[a-zA-Z0-9_.-]+\.(?:css|js)$/.test(url.pathname)) {
      const asset = await env.ASSETS.fetch(request)
      if (!asset.ok) return asset
      const response = new Response(asset.body, asset)
      response.headers.set("cache-control", "public, max-age=31536000, immutable")
      return response
    }
    if (/^\/(assets|art|supply)(?:\/|$)/.test(url.pathname) || /\.[a-z0-9]+$/i.test(url.pathname) ||
      !/text\/html|\*\/\*/.test(request.headers.get("accept") ?? "*/*")) return problem("Not found", 404)
    return document(request, url, env)
  },
}
