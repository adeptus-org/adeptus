import { defineConfig } from "vite-plus"
import type { ViteDevServer } from "vite"
import { activityApi } from "./src/playground/backend/activity"
import { projectsApi } from "./src/playground/backend/projects"

function installProjects(server: Pick<ViteDevServer, "middlewares">) {
  server.middlewares.use(projectsApi())
}

export default defineConfig({
  plugins: [activityApi(), {
    name: "demo-projects-api",
    configureServer: installProjects,
    configurePreviewServer: installProjects,
  }],
  test: { include: ["test/**/*.test.ts"] },
})
