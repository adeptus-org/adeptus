import { bindings, defineConfig } from "cf/config"
import { requiredOrigin } from "./cloud/origin.ts"

export default defineConfig({
  worker: {
    name: "adeptus-supply",
    entrypoint: "./cloud/storefront/worker.ts",
    compatibilityDate: "2026-12-03",
    compatibilityFlags: ["global_fetch_strictly_public", "nodejs_compat"],
    workersDev: true,
    env: {
      API_ORIGIN: bindings.text(requiredOrigin("SUPPLY_API_ORIGIN")),
      ASSETS: bindings.assets(),
    },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  },
})
