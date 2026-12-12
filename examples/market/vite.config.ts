import { defineConfig } from "vite-plus"
import { routerPlugin } from "effect-router/vite"

export default defineConfig(({ command, isSsrBuild, isPreview }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: isSsrBuild ? "dist/server" : "dist/client" },
  plugins: [routerPlugin({ apiPrefixes: ["/public-demo/_data"], ssr: isPreview === true })],
  test: { include: ["test/**/*.test.ts"] },
}))
