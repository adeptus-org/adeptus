import type { Plugin } from "vite"
import { defineConfig } from "vite"
import { projectsApi } from "./server/projects"

/**
 * A small HTTP API for the demo, served by Vite itself: the activity feed, with the
 * cache headers any API or CDN sends. Its content changes every 5 seconds; it is
 * fresh for 3 and may be shown stale for 20 more while it is asked again. A request
 * that carries the current ETag gets a 304 with no body.
 */
function activityApi(): Plugin {
  const served = { full: 0, notModified: 0 }
  return {
    name: "demo-activity-api",
    configureServer(server) {
      server.middlewares.use(projectsApi())
      server.middlewares.use("/api/stats", (_request, response) => {
        response.setHeader("content-type", "application/json")
        response.setHeader("cache-control", "no-store")
        response.end(JSON.stringify(served))
      })
      server.middlewares.use("/api/activity", (request, response) => {
        const bucket = Math.floor(Date.now() / 5000)
        const etag = `"activity-${bucket}"`
        setTimeout(() => {
          response.setHeader("cache-control", "max-age=3, stale-while-revalidate=20")
          response.setHeader("etag", etag)
          if (request.headers["if-none-match"] === etag) {
            served.notModified++
            response.statusCode = 304
            return response.end()
          }
          served.full++
          const at = new Date(bucket * 5000)
          const when = at.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
          response.setHeader("content-type", "application/json")
          response.end(JSON.stringify({
            generatedAt: when,
            items: [
              { when: `Hoy, ${when}`, what: "Órbita: nueva versión del cartel principal" },
              { when: "Ayer, 18:05", what: "Atlas: pruebas de color del tercer recorrido" },
              { when: "Martes", what: "Prisma: sesión de fotos con fondos translúcidos" },
            ],
          }))
        }, 600)
      })
    },
  }
}

export default defineConfig({ plugins: [activityApi()] })
