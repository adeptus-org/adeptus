import { Effect, Fiber, FiberSet, Layer, Option, Ref, Schema, SubscriptionRef } from "effect"
import { Session } from "./router"
import { WebRouter } from "./router/web"
import { Navigation } from "./router/advanced"
import { atlasId, ProjectId } from "./demo/api"
import { DemoUser, HoldAlice, NextScenario, ProjectApiFake, SignedIn } from "./demo/api.fake"
import type { Scenario } from "./demo/api.fake"
import { pages } from "./demo/pages"
import { QueriesLive } from "./demo/queries"
import { project, routes } from "./demo/routes"
import { dom } from "./demo/views"

// The demo's panel chooses how the router runs; each choice is kept in localStorage
// and takes effect on a reload.

type Preference = "auto" | "native" | "emulated"
const PREFERENCE_KEY = "effect-router:commit"
const stored = localStorage.getItem(PREFERENCE_KEY)
const preference: Preference = stored === "native" || stored === "emulated" ? stored : "auto"

// Who is signed in: Alice or Bob, in a cookie the server reads too (npm run dev:ssr).
const cookieUser = Schema.decodeUnknownOption(DemoUser)(document.cookie.match(/(?:^|; )demo-user=(\w+)/)?.[1])
const firstUser: DemoUser = Option.getOrElse(cookieUser, () => "alice" as const)

// The app's session, which the router follows: its identity is who is signed in.
const SessionLive = Layer.effect(
  Session.SessionIdentity,
  Effect.map(SignedIn, (signedIn) => ({ current: SubscriptionRef.get(signedIn), changes: SubscriptionRef.changes(signedIn) })),
)

// Where the store keeps what it holds besides memory.
type Storage = "memory" | "session" | "local"
const STORAGE_KEY = "effect-router:storage"
const storedChoice = localStorage.getItem(STORAGE_KEY)
const storage: Storage = storedChoice === "memory" || storedChoice === "local" ? storedChoice : "session"

// The router, built and drawn: a scoped Layer. The routes' services come from the
// project's query over the fake API, which reads the scenario the panel sets. The
// query's entries are kept in the router's store.
const AppLive = WebRouter.layer({
  routes,
  pages,
  root: "#view",
  storage,
  navigationMode: preference,
  // Under `npm run dev:ssr` the server drew the first screen and left its payload in
  // the page: the store adopts the entries it shipped, and the screen is drawn at once.
  hydrate: true,
  notFound: (props) => dom(props.document).errorScreen("Página no encontrada", "Ninguna ruta coincide con esta dirección.", null),
  errorView: (props) => dom(props.document).errorScreen("No se pudo abrir esta página", props.error.message, props.retry),
  loadingView: (props) => dom(props.document).loadingScreen(),
  onScreen: (view) => {
    const title = view.querySelector("h1")
    if (title) document.title = `${title.textContent} · Effect Router`
  },
}).pipe(
  Layer.provide(QueriesLive),
  Layer.provide(ProjectApiFake),
  Layer.provide(SessionLive),
  Layer.provideMerge(Layer.mergeAll(NextScenario.layer, SignedIn.layerAs(firstUser), HoldAlice.layer)),
)

/** The router service, typed by the demo's routes. */
const AppRouter = WebRouter.typed(routes)

const orbitaId = Schema.decodeUnknownSync(ProjectId)("732215c3-80d5-42c1-b515-10842e90b860")
const prismaId = Schema.decodeUnknownSync(ProjectId)("62f6c459-e617-40b8-8506-e77225feae2b")

const outlet = document.querySelector<HTMLElement>("#view")!
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
// The page's own building blocks, for what main draws outside the router.
const { element, heading } = dom(document)

// The page around the outlet ------------------------------------------------

const program = Effect.gen(function*() {
  const router = yield* AppRouter
  const scenario = yield* NextScenario
  const signedIn = yield* SignedIn
  const holdAlice = yield* HoldAlice
  // What the page's buttons start runs in the program's scope.
  const run = yield* FiberSet.makeRuntime<NextScenario>()

  const controls = yield* Effect.acquireRelease(
    Effect.sync(() => new AbortController()),
    (controller) => Effect.sync(() => controller.abort()),
  )
  const listen = (control: HTMLElement, type: string, handler: () => void) =>
    control.addEventListener(type, handler, { signal: controls.signal })

  // What the next project load does: a Ref the loader reads.
  const resetScenario = () => {
    document.querySelector<HTMLInputElement>('input[name="scenario"][value="success"]')!.checked = true
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scenario"]')) {
    listen(input, "change", () => run(Ref.set(scenario, input.value as Scenario)))
  }

  // The session -------------------------------------------------------------
  // Alice or Bob: the router follows the change at once, on the page it is on.
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="user"]')) {
    input.checked = input.value === firstUser
    listen(input, "change", () => {
      const user = Schema.decodeUnknownOption(DemoUser)(input.value)
      if (Option.isNone(user)) return
      document.cookie = `demo-user=${user.value}; path=/; samesite=lax`
      run(SubscriptionRef.set(signedIn, user.value))
    })
  }
  // While checked, Alice's inbox answers only when it is unchecked: her late answer,
  // after Bob signed in, is never shown.
  const hold = document.querySelector<HTMLInputElement>("#hold-alice")!
  listen(hold, "change", () => run(SubscriptionRef.set(holdAlice, hold.checked)))

  // The commit mode -------------------------------------------------------
  const native = Navigation.hasNativePrecommit()
  $("#mode").textContent = router.mode === "native" ? "nativo" : "emulado"
  $("#mode").className = router.mode === "native" ? "mode-native" : ""
  $("#mode-explained").textContent = router.mode === "native"
    ? "Este navegador tiene NavigationPrecommitController: cada navegación espera sus datos en un precommitHandler, y el navegador muestra su propio indicador de carga."
    : native
    ? "Emulación forzada: el evento navigate se cancela con preventDefault(), se cargan los datos y se navega otra vez con una marca en info."
    : "Este navegador no tiene precommitHandler: el evento navigate se cancela con preventDefault(), se cargan los datos y se navega otra vez con una marca en info."
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="commit"]')) {
    input.checked = input.value === preference
    if (input.value === "native" && !native) input.disabled = true
    listen(input, "change", () => {
      localStorage.setItem(PREFERENCE_KEY, input.value)
      location.reload()
    })
  }

  // The cache's storage ------------------------------------------------------
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="storage"]')) {
    input.checked = input.value === storage
    listen(input, "change", () => {
      localStorage.setItem(STORAGE_KEY, input.value)
      location.reload()
    })
  }
  listen($("#clear-storage"), "click", () => {
    for (const area of [sessionStorage, localStorage]) {
      for (const key of Object.keys(area)) if (key.startsWith("effect-router") && key !== STORAGE_KEY && key !== PREFERENCE_KEY) area.removeItem(key)
    }
    location.reload()
  })

  // Other ways to navigate ------------------------------------------------
  const told = $("#navigate-result")
  listen($("#via-navigation"), "click", () => {
    // Not the router's API: the browser's own, which the router hears like any other.
    const move = window.navigation.navigate(project.href({ id: orbitaId }))
    move.committed?.catch(() => undefined)
    move.finished?.catch(() => undefined)
  })
  listen($("#via-location"), "click", () => {
    location.href = project.href({ id: prismaId })
  })
  listen($("#via-router"), "click", () => {
    told.textContent = "router.navigate(…) en curso"
    run(
      router.navigate(project.href({ id: atlasId })).pipe(
        Effect.match({
          onSuccess: (result) => `router.navigate → ${result._tag} ${result.href}`,
          onFailure: (error) => `router.navigate → ${error._tag}: ${error.message}`,
        }),
        Effect.tap((text) => Effect.sync(() => (told.textContent = text))),
      ),
    )
  })
  listen($("#via-back"), "click", () => run(router.back))
  listen($("#via-reload"), "click", () => run(router.reload))

  // The status bar ----------------------------------------------------------
  let shown = -1
  let actionsSeen = router.snapshot().actions
  const status = () => {
    const state = router.snapshot()
    const screen = state.screen
    $("#current-path").textContent = location.pathname + location.search + location.hash
    $("#source").textContent = {
      network: "red",
      cache: "cache",
      "stale-cache": "cache vieja, revalidando",
      stored: `guardados en ${storage === "local" ? "localStorage" : "sessionStorage"}, revalidando`,
      persisted: "guardados en la entrada, revalidando",
    }[state.source]
    $("#pending").textContent = state.pending
      ? `cargando ${state.pending.href}`
      : screen._tag === "Loading"
      ? "cargando (commit inmediato)"
      : "listo"
    if (state.linkFailure || screen.screenId !== shown || state.actions !== actionsSeen) resetScenario()
    shown = screen.screenId
    actionsSeen = state.actions
  }
  status()
  yield* Effect.acquireRelease(Effect.sync(() => router.subscribe(status)), (stop) => Effect.sync(stop))
  return yield* Effect.never
})

// Every failure of the start is typed in E: the browser has no Navigation API, the
// pages are not one per route, or #view is not there.
const rootFiber = Effect.runFork(
  program.pipe(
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
