import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"

const token = process.env.ROUTER_DEVTOOLS_TOKEN

export default defineConfig({
  plugins: [adeptus({ devtools: { headless: token ? { token } : undefined } })],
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
})
