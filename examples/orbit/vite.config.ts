import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ mode }) => ({
  plugins: [orbitLivePlugin(), adeptus({ devtools: true, spaDev: mode === "csr", apiPrefixes: ["/lab-api"] })],
  test: { include: ["test/**/*.test.ts"] },
}))
