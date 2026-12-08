import { bindings, defineConfig, exports } from "cf/config"

const name = "effect-router-supply-api"

export default defineConfig({
  worker: {
    name,
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-03",
    workersDev: true,
    env: { CARTS: bindings.durableObject({ worker: name, exportName: "SupplyCart" }) },
    exports: { SupplyCart: exports.durableObject({ storage: "sqlite" }) },
  },
})
