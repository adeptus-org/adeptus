import { defineConfig } from "vite-plus"
import { routerPlugin } from "effect-router/vite"

export default defineConfig(({ command, isSsrBuild }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: isSsrBuild ? "dist/server" : "dist/client" },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [routerPlugin()],
  test: { include: ["test/**/*.test.ts"] },
}))
