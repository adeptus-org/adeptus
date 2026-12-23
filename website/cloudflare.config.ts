import { defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: process.env.DOCS_WORKER ?? "adeptus-docs",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    assets: { htmlHandling: "drop-trailing-slash", notFoundHandling: "404-page" },
  },
})
