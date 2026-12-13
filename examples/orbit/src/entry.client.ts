import { Devtools } from "@adeptus/devtools"
import * as Cache from "@adeptus/core/cache"
import { start } from "@adeptus/core/web"
import { app } from "./app"
import { client } from "./data"
import { watchReads } from "./timing/browser"

const stopWatching = watchReads()
const mounted = start(app, {
  root: "#view",
  // Explicit false currently records a rejected hydration even on a pure CSR start.
  ...(import.meta.env.MODE === "csr" ? {} : { hydrate: true }),
  cache: Cache.memory,
  provide: client,
  devtools: import.meta.env.DEV ? Devtools.layer({ root: "#view", bridge: import.meta.hot }) : undefined,
})
mounted.then(
  () => {
    document.documentElement.dataset.appReady = ""
  },
  (error) => {
    const view = document.querySelector("#view") ?? document.body
    view.setAttribute("role", "alert")
    view.textContent = "No se pudo iniciar el monitor. Recarga la página."
    console.error(error)
  },
)
if (import.meta.hot) {
  import.meta.hot.accept()
  import.meta.hot.dispose(stopWatching)
  import.meta.hot.dispose(() =>
    mounted.then(
      (router) => router.dispose(),
      () => undefined,
    ),
  )
}
