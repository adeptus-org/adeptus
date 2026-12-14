import { Effect } from "effect"
import { marketClient } from "../src/data"
import { app } from "../src/app"
import { detail } from "../src/routes"
import { start } from "@adeptus/core/web"
import { notify, observeMarket } from "./client-probe"
import * as Cache from "@adeptus/core/cache"

async function mountClient() {
  const root = document.querySelector<HTMLElement>("#view")
  const served = root?.querySelector<HTMLElement>(":scope > [data-testid=detail]")
  if (!root || !served) throw new Error("Missing server-rendered market summary.")

  const running = await start(app, { root, hydrate: true, cache: Cache.memory, provide: marketClient })
  await Effect.runPromise(running.router.firstScreen)
  if (root.firstElementChild !== served || root.dataset.route !== detail.id) {
    throw new Error("The Outlet did not mount the server-rendered market summary.")
  }

  observeMarket(running, root)
}

let started: Promise<void> | undefined
export function startClient() {
  return started ??= mountClient().catch((error: unknown) => {
    notify("error", error instanceof Error ? error.message : String(error))
    throw error
  })
}
