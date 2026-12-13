import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  preview: { port: 4178 },
  plugins: [adeptus({ output: "static", hydrate: true })],
})
