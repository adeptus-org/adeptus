import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ mode }) => ({
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [orbitLivePlugin(), adeptus({ devtools: true, spaDev: mode === "csr" })],
  test: { include: ["test/**/*.test.ts"] },
}))
