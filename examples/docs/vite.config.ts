import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { defineConfig } from "vite-plus"

export default defineConfig({
  appType: "custom",
  preview: { port: 4178 },
  plugins: [
    {
      name: "docs-static-pages",
      configurePreviewServer(server) {
        const missingPage = resolve(server.config.root, server.config.build.outDir, "404.html")
        server.middlewares.use((request, _response, next) => {
          const url = new URL(request.url ?? "/", "http://localhost")
          if (url.pathname === "/" || /^\/docs(?:\/[\w-]+)?\/?$/u.test(url.pathname)) {
            request.url = url.pathname.replace(/\/$/u, "") + "/index.html" + url.search
          }
          next()
        })
        return () => {
          server.middlewares.use((request, response, next) => {
            if (!/text\/html|\*\/\*/u.test(request.headers.accept ?? "*/*")) return next()
            void readFile(missingPage).then(
              (html) => response.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end(html),
              next,
            )
          })
        }
      },
    },
  ],
})
