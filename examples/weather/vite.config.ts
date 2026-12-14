import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

const token = process.env.ROUTER_DEVTOOLS_TOKEN

export default defineConfig({
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [adeptus({ devtools: { headless: token ? { token } : undefined } })],
  test: { include: ["test/**/*.test.ts"] },
})
