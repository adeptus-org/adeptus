import type { Plugin } from "vite"
import { defineConfig } from "vite"
import { activityApi } from "./src/demo/playground/backend/activity"
import { projectsApi } from "./src/demo/playground/backend/projects"

/** The demo's fake backend, served by Vite itself: what `src/demo/playground/api.fake.ts` reads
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
