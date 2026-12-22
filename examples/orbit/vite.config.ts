import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ mode }) => ({
  plugins: [orbitLivePlugin(), adeptus({ devtools: true, spaDev: mode === "csr" })],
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
      // The globe paints a canvas: there is no element tree for a view to describe.
      { files: ["src/globe/**"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
      // The browser's clock for one document: the server never runs it.
      { files: ["src/timing/browser.ts"], rules: { "adeptus-app/no-module-state": "off" } },
      // The entry reports a failed start, when no view exists to draw the message.
      { files: ["src/entry.client.ts"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
}))
