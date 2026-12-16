import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { guideData } from "./guide-data"

const origin = new URL(process.env.DOCS_ORIGIN ?? "http://localhost:4178").origin

export default defineConfig({
  define: { __DOCS_ORIGIN__: JSON.stringify(origin) },
  preview: { port: 4178 },
  plugins: [guideData(), adeptus({ output: "static", hydrate: true, sitemap: { origin } })],
})
