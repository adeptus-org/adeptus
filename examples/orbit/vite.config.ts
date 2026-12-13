import { defineConfig } from "vite-plus"
import { routerPlugin } from "@adeptus/core/vite"
import { devtoolsBridge } from "@adeptus/devtools/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ command, mode }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: "dist/client" },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [orbitLivePlugin(), devtoolsBridge(), routerPlugin({ ssr: mode !== "csr", apiPrefixes: ["/lab-api"] })],
  test: { include: ["test/**/*.test.ts"] },
}))
