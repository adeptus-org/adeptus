import { Query } from "@adeptus/core"
import { NavigationUnsupported, start } from "@adeptus/core/web"
import { app, queries } from "./app"

// The browser entry the plugin would generate, plus a note for browsers without the
// Navigation API: the server-rendered pages and their forms keep working there.
const mounted = start(app, { root: "#view", hydrate: true, provide: Query.client(queries) })
mounted.then(
  () => {
    document.documentElement.dataset.appReady = ""
  },
  async (error: unknown) => {
    // Platform startup can fail before the async module's outlet has been parsed.
    if (document.readyState === "loading") {
      await new Promise<void>((resolve) =>
        document.addEventListener("DOMContentLoaded", () => resolve(), { once: true }),
      )
    }
    const view = document.querySelector<HTMLElement>("#view") ?? document.body
    if (error instanceof NavigationUnsupported) {
      document.documentElement.dataset.appMode = "document"
      const notice = document.createElement("p")
      notice.className = "compatibility-note"
      notice.setAttribute("role", "status")
      const served = view.querySelector('[data-testid="catalog"], [data-testid="detail"]')
      notice.textContent = served
        ? "You can browse market summaries on this server-rendered page. Live trades require a browser that supports the Navigation API."
        : error.message
      if (served) view.prepend(notice)
      else view.replaceChildren(notice)
      return
    }
    view.setAttribute("role", "alert")
    view.textContent = error instanceof Error ? error.message : "Adeptus could not start."
  },
)
if (import.meta.hot) {
  import.meta.hot.accept()
  import.meta.hot.dispose(() =>
    mounted.then(
      (running) => running.dispose(),
      () => undefined,
    ),
  )
}
