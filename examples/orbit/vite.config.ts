import { defineConfig } from "vite-plus"
import { routerPlugin } from "effect-router/vite"
import { devtoolsBridge } from "effect-router-devtools/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ command, mode }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: "dist/client" },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [orbitLivePlugin(), devtoolsBridge(), routerPlugin({ ssr: mode !== "csr", apiPrefixes: ["/lab-api"] })],
  test: { include: ["test/**/*.test.ts"] },
}))
