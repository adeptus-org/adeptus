import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import type { ApiTransport } from "./playground/api.fake"
import { activityApi } from "./playground/backend/activity"
import { memoryCatalog, projectsApi } from "./playground/backend/projects"
import { app } from "./app/app"
import { actions } from "./.adeptus/actions.server"
import { servicesForRequest, statusForScreen } from "./app/services.server"

// A Worker supplies the visitor's Durable Object. Node uses the local HTTP API.
export const entryFor = (transport?: ApiTransport) =>
  createServerEntry(app, {
    actions,
    cache: Cache.memory,
    requestLayer: (request) => servicesForRequest(request, transport),
    status: statusForScreen,
    includeJournal: import.meta.env.DEV,
    // The dev server lets only its own loopback forms ask for their stages' timings.
    actionTimings: import.meta.env.DEV,
  })

const local = entryFor()
export const render = local.render

// Vite dev, preview and the built Node server dispatch the same Web API.
// The Cloudflare entry uses a separate Durable Object for each visitor.
const catalog = memoryCatalog()
const served = { full: 0, notModified: 0 }
export function handleRequest(request: Request) {
  const { pathname } = new URL(request.url)
  if (pathname === "/api/activity" || pathname === "/api/stats") return activityApi(request, served)
  if (pathname.startsWith("/api/")) return projectsApi(request, catalog)
  return local.handleRequest(request)
}
