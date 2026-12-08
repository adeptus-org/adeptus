import type { Connect, Plugin } from "vite"
import { defineConfig } from "vite"
import { activityApi } from "./src/demo/playground/backend/activity.ts"
import { projectsApi } from "./src/demo/playground/backend/projects.ts"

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

// A direct visit to either app must load its own HTML and client entry.
const publicDemoDocument: Connect.NextHandleFunction = (request, _response, next) => {
  const path = (request.url ?? "").split("?", 1)[0]
  if ((request.method === "GET" || request.method === "HEAD") && /^\/public-demo(?:\/|$)/.test(path) &&
      /text\/html|\*\/\*/.test(request.headers.accept ?? "*/*")) {
    request.url = "/public-demo/index.html"
  }
  next()
}

export default defineConfig({
  plugins: [demoApi(), activityApi(), {
    name: "public-demo-document",
    configureServer(server) {
      // In middleware mode startSsr selects and renders the matching template itself.
      if (!server.config.server.middlewareMode) server.middlewares.use(publicDemoDocument)
    },
    configurePreviewServer(server) { server.middlewares.use(publicDemoDocument) },
  }],
  build: { rolldownOptions: { input: ["index.html", "public-demo/index.html"] } },
})
