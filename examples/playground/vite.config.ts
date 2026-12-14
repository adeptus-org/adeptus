import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({
      spaDev: mode !== "ssr",
      scriptNonce: false,
      devtools: { actions: true },
      adapter: mode === "cloudflare" ? "cloudflare" : "node",
    }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  test: { include: ["test/**/*.test.ts"] },
}))
