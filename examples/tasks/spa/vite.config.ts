import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

// `vp build spa` writes a browser-only app to spa/dist: an index.html and its assets.
export default defineConfig({
  plugins: [adeptus({ output: "spa" })],
})
