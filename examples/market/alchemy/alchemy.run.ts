import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"
import { compatibilityDate, main } from "./config.ts"

const database = Cloudflare.D1.Database("Catalog", { migrations: "./migrations" })
const website = Cloudflare.Website.Vite("Market", {
  main,
  compatibility: { date: compatibilityDate },
  assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  env: { DB: database },
})

export type Bindings = Cloudflare.InferEnv<typeof website>

export default Alchemy.Stack(
  "AdeptusMarket",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.map(website, (site) => ({ url: site.url })),
)
