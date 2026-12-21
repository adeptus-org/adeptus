import { NavigationUnsupported, start } from "@adeptus/core/web"
import { app, services } from "./app"

// Before the page is hydrated: showing the controls that need scripts moves the text, and
// the browser scrolls to the address's section only once. Each page's head keeps it after.
document.documentElement.dataset.enhanced = ""

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  provide: services,
})

mounted.then(
  // As the generated entry does: the page answers from here on.
  () => document.documentElement.setAttribute("data-app-ready", ""),
  (error: unknown) => {
    // Every route also has a complete HTML document and ordinary links.
    if (!(error instanceof NavigationUnsupported)) console.error("Could not start Adeptus", error)
  },
)

if (import.meta.hot) {
  import.meta.hot.dispose(() =>
    mounted.then(
      (running) => running.dispose(),
      () => undefined,
    ),
  )
}
