import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  plugins: [adeptus({ apiPrefixes: ["/public-demo/_data"], spaDev: true })],
  test: { include: ["test/**/*.test.ts"] },
})
