import { defineConfig } from "vite-plus"
import { routerPlugin } from "effect-router/vite"
import { devtoolsBridge } from "effect-router-devtools/vite"

const token = process.env.ROUTER_DEVTOOLS_TOKEN

export default defineConfig(({ command, isSsrBuild }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: isSsrBuild ? "dist/server" : "dist/client" },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [
    devtoolsBridge({ headless: token ? { token } : undefined }),
    routerPlugin(),
  ],
  test: { include: ["test/**/*.test.ts"] },
}))
