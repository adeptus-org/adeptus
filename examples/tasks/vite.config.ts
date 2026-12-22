import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

// `vp build` builds the Node server; `vp build --mode cloudflare` builds the Worker.
export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({ adapter: mode === "cloudflare" ? "cloudflare" : "node" }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  test: { include: ["test/**/*.test.ts"] },
  // Views draw their controls with @adeptus/ui and never drive the DOM by hand.
  lint: {
    jsPlugins: ["@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**", "spa/src/**"],
        rules: { "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
      },
    ],
  },
}))
