import * as Cache from "@adeptus/core/cache"
import { Devtools } from "@adeptus/devtools"
import { start } from "@adeptus/core/web"
import { app } from "./app"
import { weatherClient } from "./data"

const mounted = start(app, {
  root: "#view",
  hydrate: true,
  cache: Cache.memory,
  provide: weatherClient,
  devtools: import.meta.env.DEV
    ? Devtools.layer({
        root: "#view",
        bridge: import.meta.hot,
        webMcp: import.meta.env.VITE_ROUTER_WEBMCP === "true",
      })
    : undefined,
})

mounted.then(
  () => {
    document.documentElement.dataset.appReady = ""
  },
  (error: unknown) => {
    const view = document.querySelector<HTMLElement>("#view") ?? document.body
    view.setAttribute("role", "alert")
    view.textContent = error instanceof Error ? error.message : "Atmosphere couldn’t start."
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
