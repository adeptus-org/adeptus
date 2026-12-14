import { bindings, defineConfig, exports } from "cf/config"

const name = "adeptus-playground"

export default defineConfig({
  worker: {
    name,
    entrypoint: "./cloud/worker.ts",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    env: {
      ASSETS: bindings.assets(),
      CATALOGS: bindings.durableObject({ worker: name, exportName: "PlaygroundCatalog" }),
    },
    exports: { PlaygroundCatalog: exports.durableObject({ storage: "sqlite" }) },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
    observability: { enabled: true, traces: { enabled: true } },
  },
})
