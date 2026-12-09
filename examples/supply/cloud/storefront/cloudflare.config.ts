import { bindings, defineConfig } from "cf/config"
import { supplyApiOrigin } from "../origin.ts"

export default defineConfig({
  worker: {
    name: "effect-router-supply",
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-03",
    compatibilityFlags: ["global_fetch_strictly_public"],
    workersDev: true,
    env: {
      API_ORIGIN: bindings.text(process.env.SUPPLY_API_ORIGIN ?? supplyApiOrigin),
      ASSETS: bindings.assets(),
    },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  },
})
