import { Effect, Fiber, Layer } from "effect"
import { Navigation, Store } from "../../router/advanced"
import { Dom, WebRouter } from "../../router/web"
import type { CommitMode, NavigationMode, Storage } from "../../router/web"
import { WebStore } from "../../router/web/advanced"
import { pages } from "../shared/pages"
import { panel, preference, storage } from "./panel.ui"
import { QueriesLive } from "../shared/queries"
import { routes } from "../shared/routes"
import { HoldAlice, NextScenario, ProjectApiFake } from "../shared/services/project-api.fake"
import { SessionLive, SignedIn, userFromCookie } from "../shared/services/session"
import { dom } from "../shared/ui/dom.ui"
import { errorView, loadingView, notFoundView } from "../shared/ui/screens.ui"

// The demo's browser entry: the router built from the routes and pages, over the
// services the routes ask for, and the panel beside it.

// Who is signed in: Alice or Bob, in a cookie the server reads too (npm run dev:ssr).
const firstUser = userFromCookie(document.cookie)

// The platform the router is mounted on, the app's own: one history, which the panel
// reads too (how it commits), the store the panel chose, which the panel invalidates
// queries in, and the page's document.
const preferred: { readonly [M in NavigationMode]: CommitMode | undefined } = { auto: undefined, native: "native", emulated: "emulated" }
const History = Navigation.layerBrowser(preferred[preference])
const Stores: { readonly [S in Storage]: Layer.Layer<Store.Store> } = {
  session: WebStore.layerSessionStorage,
  local: WebStore.layerLocalStorage,
  memory: Store.layerMemory,
}
// Views resolve their addresses against the history's own, read as it moves.
const DomLive = Layer.effect(Dom, Effect.map(Navigation.Navigation, (navigation) => ({ document, base: navigation.currentUrl })))
const Platform = Layer.mergeAll(DomLive, Stores[storage]).pipe(Layer.provideMerge(History))

// The router, built and drawn on that platform: a scoped Layer. The routes' services
// come from the project's query over the fake API, which reads the scenario the panel
// sets. The query's entries are kept in the router's store.
const AppLive = WebRouter.layerWithPlatform({
  routes,
  pages,
  root: "#view",
  // Under `npm run dev:ssr` the server drew the first screen and left its payload in
  // the page: the store adopts the entries it shipped, and the screen is drawn at once.
  hydrate: true,
  notFound: notFoundView,
  errorView,
  loadingView,
  onScreen: (view) => {
    const title = view.querySelector("h1")
    if (title) document.title = `${title.textContent} · Effect Router`
  },
}).pipe(
  Layer.provide(QueriesLive),
  Layer.provide(ProjectApiFake),
  Layer.provide(SessionLive),
  Layer.provideMerge(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(firstUser), HoldAlice.layer, Platform)),
)

const outlet = document.querySelector<HTMLElement>("#view")!
// The page's own building blocks, for what is drawn outside the router.
const { element, heading } = dom(document)

// Every failure of the start is typed in E: the browser has no Navigation API, the
// pages are not one per route, or #view is not there.
const rootFiber = Effect.runFork(
  panel({ firstUser }).pipe(
    Effect.provide(AppLive),
    Effect.scoped,
    Effect.catchTags({
      NavigationUnsupported: (error) =>
        Effect.sync(() => {
          outlet.replaceChildren(heading("Navegador no compatible"), element("p", "view-description", error.message))
        }),
      InvalidPages: (error) => Effect.sync(() => outlet.replaceChildren(heading("Páginas incompletas"), element("p", "", error.message))),
      RootNotFound: (error) => Effect.logError(error.message),
    }),
  ),
)

if (import.meta.hot) {
  import.meta.hot.accept()
  import.meta.hot.dispose(() => Effect.runPromise(Fiber.interrupt(rootFiber)))
}
