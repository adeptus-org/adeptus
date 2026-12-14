import * as Cache from "@adeptus/core/cache"
import { NavigationUnsupported, start } from "@adeptus/core/web"
import { marketClient } from "./data"
import { app } from "./app"

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  cache: Cache.memory,
  provide: marketClient,
  onScreen(view) {
    const title = view.querySelector("h1")?.textContent
    if (title) document.title = `${title} · Adeptus`
  },
})
mounted.then(() => {
  document.documentElement.dataset.appReady = ""
}, async (error: unknown) => {
  // Platform startup can fail before the async module's outlet has been parsed.
  if (document.readyState === "loading") {
    await new Promise<void>(resolve => document.addEventListener("DOMContentLoaded", () => resolve(), { once: true }))
  }
  const view = document.querySelector<HTMLElement>("#view") ?? document.body
  if (error instanceof NavigationUnsupported) {
    document.documentElement.dataset.appMode = "document"
    const notice = document.createElement("p")
    notice.className = "compatibility-note"
    notice.setAttribute("role", "status")
    if (view.querySelector('[data-testid="catalog"], [data-testid="detail"]')) {
      notice.textContent = "You can browse market summaries on this server-rendered page. Live trades require a browser that supports the Navigation API."
      view.prepend(notice)
      // The server accepts GET document requests. Refresh stays usable without the router.
      const form = view.querySelector<HTMLFormElement>("form.refresh")
      if (form) {
        form.method = "get"
        form.querySelector('[name="intent"]')?.removeAttribute("name")
      }
      return
    }
    notice.textContent = error.message
    view.replaceChildren(notice)
    return
  }
  view.setAttribute("role", "alert")
  view.textContent = error instanceof Error ? error.message : "Adeptus could not start."
})
if (import.meta.hot) {
  import.meta.hot.accept()
  import.meta.hot.dispose(() => mounted.then((running) => running.dispose(), () => undefined))
}
