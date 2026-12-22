import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

const token = process.env.ROUTER_DEVTOOLS_TOKEN

export default defineConfig({
  plugins: [adeptus({ devtools: { headless: token ? { token } : undefined } })],
  test: { include: ["test/**/*.test.ts"] },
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
})
