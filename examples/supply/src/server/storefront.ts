import { Option } from "effect"
import type { AnyRoute, RouterState } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { createServerEntry, type ServerEntry } from "@adeptus/core/server"
import { actions } from "../.adeptus/actions.server"
import { SupplyError } from "../api/client"
import { app } from "../app"
import { Inventory, publicConfig, services } from "../app.server"
import { serveArt } from "./network"
import { addCookie, shopperSession } from "./shopper"

/** How a host serves the shop's inventory and its public files. */
export interface Platform {
  /** A deployed inventory API, or none to answer from this server's own `/api`. */
  readonly apiOrigin: Option.Option<string>
  /** Answers `/api/*`: the local inventory, or a proxy to the deployed one. */
  readonly api: (request: Request) => Promise<Response>
  /** A file of the client build, as the host keeps it: a product image here. */
  readonly asset: (path: string, request: Request) => Promise<Response>
}

/** Answered by the entry before any static file: the inventory, and the product images,
 * which the network lab can slow down or fail. */
const prefixes = ["/api", "/art"]
const artPath = /^\/art\/[a-z0-9-]+\.webp$/

const text = (message: string, status: number) =>
  new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  })

/** A write from another site never reaches the inventory, which trusts this origin's cookie. */
function crossSite(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return false
  const origin = request.headers.get("origin")
  return (
    (origin !== null && origin !== new URL(request.url).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
}

/** The request as its shopper's: the shop's cookies only, with a bag issued if it had none. */
function asShopper(request: Request) {
  const { cookie, fresh } = shopperSession(request)
  const headers = new Headers(request.headers)
  headers.set("cookie", cookie)
  return { request: new Request(request, { headers }), fresh }
}

/** Hands a newly issued bag to the browser with the response that used it. */
function issue(response: Response, fresh: Option.Option<string>, url: URL) {
  if (Option.isNone(fresh)) return response
  const headers = new Headers(response.headers)
  addCookie(headers, fresh.value, url)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

/**
 * The shop's server entry: its pages, forms and reads, the inventory under `/api` and the
 * product images under `/art`. Built once per host. Each document and form reads with a
 * single bag, established before any parallel read: a document hands a new one to the
 * browser, a form only once its write succeeded.
 */
export function storefront(platform: Platform): ServerEntry {
  const entry = createServerEntry(app, {
    actions,
    requireEveryForm: true,
    appLayer: Inventory.layer(platform.apiOrigin),
    requestLayer: services,
    cache: Cache.memory,
    scriptNonce: false,
    config: (request) => publicConfig(request, platform.apiOrigin),
    // A failed read answers with the inventory's own status: 404 for an unknown product.
    status: ({ screen }: RouterState<AnyRoute>) =>
      screen._tag === "Failed" && screen.error._tag === "LoadFailed" && screen.error.error instanceof SupplyError
        ? Option.some(screen.error.error.status)
        : Option.none(),
  })
  const defaultProfile = Option.isSome(platform.apiOrigin) ? "real" : "fast"

  async function art(request: Request) {
    const path = new URL(request.url).pathname
    if (!artPath.test(path)) return text("File not found", 404)
    if (request.method !== "GET" && request.method !== "HEAD") return text("Method not allowed", 405)
    const file = await platform.asset(path, request)
    if (!file.ok) return file
    return serveArt(request, new Uint8Array(await file.arrayBuffer()), defaultProfile)
  }

  return {
    apiPrefixes: [...entry.apiPrefixes, ...prefixes],
    pages: entry.pages,
    dispose: entry.dispose,
    revalidate: entry.revalidate,
    async render(request, template) {
      const shopper = asShopper(request)
      return issue(await entry.render(shopper.request, template), shopper.fresh, new URL(request.url))
    },
    handleRequest(request, template) {
      const path = new URL(request.url).pathname
      if (path.startsWith("/api/")) {
        return crossSite(request)
          ? Promise.resolve(text("Cross-origin submission refused", 403))
          : platform.api(request)
      }
      if (path.startsWith("/art/")) return art(request)
      const shopper = asShopper(request)
      return entry.handleRequest(shopper.request, template)?.then((response) =>
        issue(
          response,
          Option.filter(shopper.fresh, () => response.status < 400),
          new URL(request.url),
        ),
      )
    },
  }
}
