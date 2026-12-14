import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

// `vp build` builds the Node server; `vp build --mode cloudflare` builds the Worker.
export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({ adapter: mode === "cloudflare" ? "cloudflare" : "node" }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  test: { include: ["test/**/*.test.ts"] },
}))
