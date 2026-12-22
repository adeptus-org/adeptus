import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { orbitLivePlugin } from "./src/live/server"

export default defineConfig(({ mode }) => ({
  plugins: [orbitLivePlugin(), adeptus({ devtools: true, spaDev: mode === "csr" })],
  test: { include: ["test/**/*.test.ts"] },
  // Views draw their controls with @adeptus/ui and never drive the DOM by hand.
  lint: {
    jsPlugins: ["@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**"],
        rules: { "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
      },
      // The globe paints a canvas: there is no element tree for a view to describe.
      { files: ["src/globe/**"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
      // The entry reports a failed start, when no view exists to draw the message.
      { files: ["src/entry.client.ts"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
}))
