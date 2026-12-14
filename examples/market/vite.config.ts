import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({
      apiPrefixes: ["/public-demo/_data"],
      spaDev: mode !== "ssr",
      adapter: mode === "cloudflare" ? "cloudflare" : "node",
    }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  test: { include: ["test/**/*.test.ts"] },
}))
