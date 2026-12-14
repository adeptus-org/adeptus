import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "adeptus-market",
    entrypoint: "./cloud/worker.ts",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    compatibilityFlags: ["global_fetch_strictly_public"],
    env: { ASSETS: bindings.assets() },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/", "/index.html", "/public-demo", "/public-demo/*"],
    },
    observability: { enabled: true, traces: { enabled: true, headSamplingRate: 0.01 } },
  },
})
