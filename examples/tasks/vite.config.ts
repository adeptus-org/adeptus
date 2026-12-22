import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"

// `vp build` builds the Node server; `vp build --mode cloudflare` builds the Worker.
export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({ adapter: mode === "cloudflare" ? "cloudflare" : "node" }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  test: { include: ["test/**/*.test.ts"] },
  // Pages follow the framework's practices, and views draw their controls with @adeptus/ui.
  lint: {
    jsPlugins: ["@adeptus/core/lint", "@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**", "spa/src/**"],
        rules: {
          ...recommended,
          "adeptus-dom/no-raw-control": "error",
          "adeptus-dom/no-imperative-dom": "error",
        },
      },
    ],
  },
}))
