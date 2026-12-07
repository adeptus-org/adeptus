import type { Plugin } from "vite"
import { defineConfig } from "vite"
import { activityApi } from "./src/demo/backend/activity"
import { projectsApi } from "./src/demo/backend/projects"

/** The demo's fake backend, served by Vite itself: what `src/demo/shared/services` reads
 * over HTTP, in dev and under `npm run dev:ssr`. */
function demoApi(): Plugin {
  return {
    name: "demo-projects-api",
    configureServer(server) {
      server.middlewares.use(projectsApi())
    },
  }
}

export default defineConfig({ plugins: [demoApi(), activityApi()] })
