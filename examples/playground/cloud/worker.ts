import { DurableObject } from "cloudflare:workers"
import { entryFor } from "../src/entry.server"
import { activityApi, type ActivityStats } from "../src/playground/backend/activity"
import { initialProjects, projectsApi, type Stored } from "../src/playground/backend/projects"

interface Env {
  ASSETS: Fetcher
  CATALOGS: DurableObjectNamespace<PlaygroundCatalog>
}

/** Each visitor can edit a persistent copy of the demo catalog. */
export class PlaygroundCatalog extends DurableObject<Env> {
  private readonly served = this.ctx.storage.kv.get<ActivityStats>("activity") ?? { full: 0, notModified: 0 }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    if (path === "/api/reset") return new Response(null, { status: 404 })
    if (path === "/api/stats" || path === "/api/activity") {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } })
      const response = await activityApi(request, this.served)
      if (path === "/api/activity") this.ctx.storage.kv.put("activity", this.served)
      return response
    }
    return projectsApi(request, {
      read: () => this.ctx.storage.kv.get<Array<Stored>>("projects") ?? initialProjects(),
      write: (projects) => this.ctx.storage.kv.put("projects", projects),
    })
  }
}

const cookieName = "__Host-playground"
const identity =
  /(?:^|;\s*)__Host-playground=([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})(?:;|$)/

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const read = request.method === "GET" || request.method === "HEAD"
    if (read && (url.pathname.startsWith("/assets/") || /\.[^/]+$/.test(url.pathname))) return env.ASSETS.fetch(request)
    if (!read) {
      const origin = request.headers.get("origin")
      if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== url.origin))
        return new Response(null, { status: 403 })
      if (request.method !== "POST") return new Response(null, { status: 405 })
    }
    const visitor = identity.exec(request.headers.get("cookie") ?? "")?.[1]
    const id = visitor ?? crypto.randomUUID()
    const catalog = env.CATALOGS.getByName(id)
    // A Durable Object has no browser HTTP cache. Forward the request without RequestCache.
    const transport = (target: string, init?: RequestInit) =>
      catalog.fetch(
        new Request(target, {
          method: init?.method,
          headers: init?.headers,
          body: init?.body,
          signal: init?.signal,
        }),
      )
    let response: Response
    if (url.pathname.startsWith("/api/")) {
      response = await catalog.fetch(request)
    } else if (!read) {
      response = (await entryFor(transport).handleRequest(request)) ?? new Response(null, { status: 405 })
    } else {
      const asset = await env.ASSETS.fetch(new URL("/index.html", url).href)
      if (!asset.ok) return new Response("HTML template unavailable", { status: 500 })
      response = await entryFor(transport).render(request, await asset.text())
    }
    const headers = new Headers(response.headers)
    if (!visitor) headers.append("set-cookie", `${cookieName}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax`)
    if (!url.pathname.startsWith("/api/")) headers.set("cache-control", "private, no-store")
    if (request.method === "HEAD") await response.body?.cancel()
    return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers })
  },
}
