import { NavigationUnsupported, start } from "@adeptus/core/web"
import { app, services } from "./app"

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  provide: services,
})

void mounted.catch((error: unknown) => {
  // Every route also has a complete HTML document and ordinary links.
  if (!(error instanceof NavigationUnsupported)) console.error("Could not start Adeptus", error)
})

if (import.meta.hot) {
  import.meta.hot.dispose(() =>
    mounted.then(
      (running) => running.dispose(),
      () => undefined,
    ),
  )
}
