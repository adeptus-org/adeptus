import { bindings, defineConfig } from "cf/config"

// Review the Worker name and the account selected in the Cloudflare CLI before deploying.
// SESSION_SECRET is a Worker secret, never a value in this file (see the README).
export default defineConfig({
  worker: {
    name: "adeptus-tasks",
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-09",
    // nodejs_compat exposes the Worker's secrets as process.env, which Effect's Config reads.
    compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
    workersDev: true,
    env: { ASSETS: bindings.assets() },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  },
})
