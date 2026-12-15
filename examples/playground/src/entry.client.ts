import { Effect, Fiber, Layer } from "effect"
import { WebRouter } from "@adeptus/core/web"
import { Devtools } from "@adeptus/devtools"
import { app } from "./app/app"
import { ClientServices } from "./app/services"
import { SignedIn, userFromCookie } from "./app/session"
import { dom } from "./app/ui/dom"
import { HoldAlice, NextScenario } from "./playground/api.fake"
import { cache, navigationMode, panel } from "./playground/panel"

// The demo's browser entry: the app mounted on the browser's platform, over the
// services its routes ask for, and the playground's panel beside it.

// Who is signed in: Alice or Bob, in a cookie the server reads too (npm run dev:ssr).
const firstUser = userFromCookie(document.cookie)

// The router, built and drawn: a scoped Layer. Its platform is the browser's, as the
// panel chose it; merged into the output, the panel reads the same history (how it
// commits) and invalidates queries in the same store as the router.
const AppLive = WebRouter.layer(app, {
  root: "#view",
  // Under `npm run dev:ssr` the server drew the first screen and left its payload in
  // the page: the store adopts the entries it shipped, and the screen is drawn at once.
  hydrate: true,
  onScreen: (view) => {
    const title = view.querySelector("h1")
    if (title) document.title = `${title.textContent} · Adeptus`
  },
}).pipe(
  // In development, the router's devtools: what it does, and what each change redraws.
  Layer.provide(
    import.meta.env.DEV ? Devtools.layer({ root: "#view", bridge: import.meta.hot, actionTimings: true }) : Layer.empty,
  ),
  Layer.provide(ClientServices),
  Layer.provideMerge(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(firstUser), HoldAlice.layer)),
  // The cache is a Layer of `@adeptus/core/cache`, chosen in the panel; without one
  // the router keeps nothing.
  Layer.provideMerge(WebRouter.platform({ cache, navigationMode })),
)

// The page's own building blocks, for what is drawn outside the router.
const { element, heading } = dom(document)

function showStartupError(title: string, message: string) {
  const show = () =>
    document.querySelector("#view")?.replaceChildren(heading(title), element("p", "view-description", message))
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show, { once: true })
  else show()
}

// Every failure of the start is typed in E: the browser has no Navigation API, the
// pages are not one per route, or #view is not there.
const rootFiber = Effect.runFork(
  panel({ firstUser }).pipe(
    Effect.provide(AppLive),
    Effect.scoped,
    Effect.catchTags({
      NavigationUnsupported: (error) => Effect.sync(() => showStartupError("Unsupported browser", error.message)),
      InvalidPages: (error) => Effect.sync(() => showStartupError("Invalid page definitions", error.message)),
      RootNotFound: (error) => Effect.logError(error.message),
      NoDocument: (error) => Effect.logError(error.message),
    }),
  ),
)

if (import.meta.hot) {
  import.meta.hot.accept()
  import.meta.hot.dispose(() => Effect.runPromise(Fiber.interrupt(rootFiber)))
}
