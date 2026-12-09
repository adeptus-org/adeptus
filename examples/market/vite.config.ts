import { defineConfig } from "vite-plus"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { dispatch, requestOf, send } from "effect-router/vite"

export default defineConfig(({ command, isSsrBuild }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: isSsrBuild ? "dist/server" : "dist/client" },
  plugins: [{
    name: "market-server-routes",
    configureServer(server) {
      if (server.config.server.middlewareMode) return
      server.middlewares.use(async (incoming, outgoing, next) => {
        const url = new URL(incoming.url ?? "/", "http://" + incoming.headers.host)
        if (!url.pathname.startsWith("/public-demo/_data/") &&
          !(incoming.method === "POST" && url.pathname.startsWith("/public-demo/item/"))) return next()
        try {
          const entry = await server.ssrLoadModule("/src/entry.server.ts")
          const request = requestOf(incoming, outgoing, url)
          const response = await entry.handleRequest(request) ?? new Response(null, { status: 404 })
          await send(response, outgoing, request.signal)
        } catch (error) { if (!outgoing.destroyed) next(error) }
      })
    },
    configurePreviewServer(server) {
      const root = server.config.root
      const entry = import(pathToFileURL(resolve(root, "dist/server/entry.server.js")).href)
      const template = () => readFile(resolve(root, "dist/client/index.html"), "utf8")
      server.middlewares.use(async (incoming, outgoing, next) => {
        const url = new URL(incoming.url ?? "/", "http://" + incoming.headers.host)
        if (!/^\/public-demo(?:\/|$)/.test(url.pathname) && url.pathname !== "/") return next()
        try {
          const request = requestOf(incoming, outgoing, url)
          await send(await dispatch(request, await entry, template), outgoing, request.signal)
        } catch (error) { if (!outgoing.destroyed) next(error) }
      })
    },
  }],
  test: { include: ["test/**/*.test.ts"] },
}))
