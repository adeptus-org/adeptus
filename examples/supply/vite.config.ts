import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({ scriptNonce: false, adapter: mode === "cloudflare" ? "cloudflare" : "node" }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
  ],
  server: { host: "127.0.0.1", port: 5183 },
  // Views draw their controls with @adeptus/ui and never drive the DOM by hand.
  lint: {
    jsPlugins: ["@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**"],
        rules: { "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
      },
      // The entry reports a failed start, when no view exists to draw the message.
      { files: ["src/entry.client.ts"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
}))
