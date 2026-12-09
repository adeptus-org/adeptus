import { Layer } from "effect"
import { marketClient } from "../src/data"
import { app } from "../src/app"
import { start } from "effect-router/web"
import { notify, observeMarket } from "./client-probe"
import { clientRenderer } from "./effect-ui-view"
import * as Cache from "effect-router/cache"

async function mountClient() {
  const root = document.querySelector<HTMLElement>("#view")
  if (!root) throw new Error("Falta el contenedor de la página.")
  const mounted = Promise.withResolvers<void>()
  const renderer = clientRenderer(mounted.resolve, mounted.reject)
  const [running] = await Promise.all([
    start(app, { root, hydrate: true, cache: Cache.memory, provide: Layer.merge(marketClient, renderer) }),
    mounted.promise,
  ])
  observeMarket(running, root)
}

let started: Promise<void> | undefined
export function startClient() {
  return started ??= mountClient().catch((error: unknown) => {
    notify("error", error instanceof Error ? error.message : String(error))
    throw error
  })
}
