import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "adeptus-project",
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-09",
    compatibilityFlags: ["global_fetch_strictly_public"],
    workersDev: true,
    env: { ASSETS: bindings.assets() },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  },
})
