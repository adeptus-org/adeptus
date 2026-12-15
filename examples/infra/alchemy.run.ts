import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { Effect } from "effect"

const compatibility = { date: "2026-11-16" }

// The public demos' domain (DEMO_DOMAIN=adeptus.run): the documentation site at its
// apex and each demo on a subdomain one level down, under the zone's own certificate.
// Unset, every Worker answers on workers.dev only.
const demoDomain = process.env.DEMO_DOMAIN
const on = (subdomain?: string) =>
  demoDomain === undefined ? {} : { domain: subdomain === undefined ? demoDomain : `${subdomain}.${demoDomain}` }
const assets = { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true } as const

// Include the linked framework sources even when the workspace version stays the same.
const memo = {
  include: [
    "src/**",
    "cloud/**",
    "alchemy/worker.ts",
    "public/**",
    "index.html",
    "*.ts",
    "package.json",
    "../../packages/*/src/**",
  ],
  lockfile: true,
}

export default Alchemy.Stack(
  "AdeptusExamples",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const docs = yield* Cloudflare.Worker("Docs", {
      compatibility,
      ...(demoDomain !== undefined && { domain: { name: demoDomain, redirects: [`www.${demoDomain}`] } }),
      assets: {
        directory: "../../website/dist",
        htmlHandling: "drop-trailing-slash",
        notFoundHandling: "404-page",
      },
    })
    const market = yield* Cloudflare.Website.Vite("Market", {
      rootDir: "../market",
      main: "alchemy/worker.ts",
      compatibility,
      ...on("market"),
      assets,
      memo,
      env: { DB: Cloudflare.D1.Database("Catalog", { migrations: "../market/alchemy/migrations" }) },
    })
    const playground = yield* Cloudflare.Website.Vite("Playground", {
      rootDir: "../playground",
      main: "cloud/worker.ts",
      compatibility,
      ...on("playground"),
      assets,
      memo,
      env: { CATALOGS: Cloudflare.DurableObject("CATALOGS", { className: "PlaygroundCatalog", storage: "sqlite" }) },
    })
    const api = yield* Cloudflare.Worker("SupplyApi", {
      main: "../supply/cloud/api/worker.ts",
      compatibility,
      ...on("supply-api"),
      env: { CARTS: Cloudflare.DurableObject("CARTS", { className: "SupplyCart", storage: "sqlite" }) },
    })
    const storefront = yield* Cloudflare.Website.Vite("Supply", {
      rootDir: "../supply",
      main: "cloud/storefront/worker.ts",
      compatibility: { ...compatibility, flags: ["global_fetch_strictly_public", "nodejs_compat"] },
      ...on("supply"),
      assets,
      memo,
      env: {
        API_ORIGIN: Output.map(api.url, (url) => {
          if (!url) throw new Error("Enable workers.dev for the Supply API")
          return new URL(url).origin
        }),
      },
    })
    return { docs: docs.url, market: market.url, playground: playground.url, api: api.url, storefront: storefront.url }
  }),
)
