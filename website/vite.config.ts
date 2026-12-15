import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { guideData } from "./guide-data"

export default defineConfig({
  preview: { port: 4178 },
  plugins: [guideData(), adeptus({ output: "static", hydrate: true })],
})
