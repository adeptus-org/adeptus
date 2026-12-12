import { defineConfig } from "vite-plus"
import type { ViteDevServer } from "vite"
import { requestOf, send } from "effect-router/vite"
import { devtoolsBridge } from "effect-router-devtools/vite"
import { activityApi } from "./src/playground/backend/activity"
import { memoryCatalog, projectsApi } from "./src/playground/backend/projects"

function installApi(server: Pick<ViteDevServer, "middlewares">) {
  const catalog = memoryCatalog()
  const served = { full: 0, notModified: 0 }
  server.middlewares.use((incoming, outgoing, next) => {
    const url = new URL(incoming.url ?? "/", "http://localhost")
    if (!url.pathname.startsWith("/api/")) return next()
    const request = requestOf(incoming, outgoing, url)
    const response = ["/api/activity", "/api/stats"].includes(url.pathname)
      ? activityApi(request, served) : projectsApi(request, catalog)
    response.then(result => send(result, outgoing, request.signal)).catch(next)
  })
}

export default defineConfig({
  plugins: [devtoolsBridge(), { name: "playground-api", configureServer: installApi, configurePreviewServer: installApi }],
  test: { include: ["test/**/*.test.ts"] },
})
