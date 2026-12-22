import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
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
  // Pages follow the framework's practices, and views draw their controls with @adeptus/ui.
  lint: {
    jsPlugins: ["@adeptus/core/lint", "@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**"],
        rules: {
          ...recommended,
          "adeptus-dom/no-raw-control": "error",
          "adeptus-dom/no-imperative-dom": "error",
        },
      },
      // The entry reports a failed start, when no view exists to draw the message.
      { files: ["src/entry.client.ts"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
}))
