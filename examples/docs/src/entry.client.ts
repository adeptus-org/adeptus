import { Effect } from "effect"
import * as Cache from "effect-router/cache"
import { NavigationUnsupported, start } from "effect-router/web"
import { app } from "./app"
import { startInteractions } from "./interactions"
import { headFor } from "./paths"

startInteractions()
const mounted = start(app, {
  root: "#view",
  hydrate: true,
  cache: Cache.memory,
  onScreen() {
    const head = Effect.runSync(headFor(new URL(location.href)))
    document.title = head.title
    document.querySelector('meta[name="description"]')?.setAttribute("content", head.description)
  },
})

void mounted.catch((error: unknown) => {
  // Every route also has a complete HTML document and ordinary links.
  if (!(error instanceof NavigationUnsupported)) console.error("Could not start Effect Router", error)
})

if (import.meta.hot) {
  import.meta.hot.dispose(() =>
    mounted.then(
      (running) => running.dispose(),
      () => undefined,
    ),
  )
}
