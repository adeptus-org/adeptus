import { hash } from "node:crypto"
import { readFileSync } from "node:fs"
import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
import { guideData } from "./guide-data"

const origin = new URL(process.env.DOCS_ORIGIN ?? "http://localhost:4178").origin

const card = readFileSync(new URL("./public/social.jpg", import.meta.url))
const revision = hash("sha256", card).slice(0, 12)

export default defineConfig({
  define: {
    __DOCS_ORIGIN__: JSON.stringify(origin),
    __SOCIAL_IMAGE__: JSON.stringify(`/social.jpg?v=${revision}`),
  },
  preview: { port: 4178 },
  // Effect and the UI SDK change less often than the site and the framework it is deployed
  // with: in their own file, a reader who comes back after a deploy still has them cached.
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                { name: "vendor", test: /[\\/]node_modules[\\/](?:effect|@ui-sdk[\\/]core)[\\/]/, tags: ["$initial"] },
              ],
            },
          },
        },
      },
    },
  },
  plugins: [guideData(), adeptus({ output: "static", hydrate: true, sitemap: { origin } })],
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
