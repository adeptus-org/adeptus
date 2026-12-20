import { hash } from "node:crypto"
import { readFileSync } from "node:fs"
import { defineConfig } from "vite-plus"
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
  plugins: [guideData(), adeptus({ output: "static", hydrate: true, sitemap: { origin } })],
})
