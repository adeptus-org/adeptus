import { Context, Effect, FiberSet, Layer, Ref, Schema } from "effect"
import { Navigation, Router, Store } from "./router"
import { Outlet, Transitions } from "./router/web"
import type { RouterService } from "./router"
import { atlasId, NextScenario, ProjectApi, ProjectId } from "./demo/api"
import type { Scenario } from "./demo/api"
import { project, routes } from "./demo/routes"
import type { AppRoute } from "./demo/routes"
import { element, errorScreen, heading, loadingScreen } from "./demo/views"
import { views } from "./demo/web"

// Wiring --------------------------------------------------------------------

class AppRouter extends Context.Service<AppRouter, RouterService<AppRoute>>()("demo/AppRouter") {}

type Preference = "auto" | "native" | "emulated"
const PREFERENCE_KEY = "effect-router:commit"
const stored = localStorage.getItem(PREFERENCE_KEY)
const preference: Preference = stored === "native" || stored === "emulated" ? stored : "auto"

// Where the store keeps what it holds: one Layer or another, nothing else changes.
type Storage = "memory" | "session" | "local"
const STORAGE_KEY = "effect-router:storage"
const storedChoice = localStorage.getItem(STORAGE_KEY)
const storage: Storage = storedChoice === "memory" || storedChoice === "local" ? storedChoice : "session"
const CacheLayer = { memory: Store.layerMemory, session: Store.layerSessionStorage, local: Store.layerLocalStorage }[
  storage
]

const Services = ProjectApi.fake().pipe(Layer.provideMerge(NextScenario.layer))
const AppLayer = Layer.effect(AppRouter, Router.make({ routes })).pipe(
  Layer.provide(Navigation.layerBrowser(preference === "auto" ? undefined : preference)),
  // What draws it: the document, each screen in a View Transition.
  Layer.provide(Transitions.layer(views)),
  Layer.provide(CacheLayer),
  Layer.provideMerge(Services),
)

const orbitaId = Schema.decodeUnknownSync(ProjectId)("732215c3-80d5-42c1-b515-10842e90b860")
const prismaId = Schema.decodeUnknownSync(ProjectId)("62f6c459-e617-40b8-8506-e77225feae2b")

const outlet = document.querySelector<HTMLElement>("#view")!
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!

// The page around the outlet ------------------------------------------------

const program = Effect.gen(function*() {
  const router = yield* AppRouter
  const scenario = yield* NextScenario
  // What the page's buttons start runs in the program's scope.
  const run = yield* FiberSet.makeRuntime<AppRouter | NextScenario>()

  // Each route's view, errorView and loadingView, drawn by the outlet.
  yield* Outlet.mount(router, outlet, views, {
    notFound: () => errorScreen("Página no encontrada", "Ninguna ruta coincide con esta dirección.", null),
    errorView: (props) => errorScreen("No se pudo abrir esta página", props.error.message, props.retry),
    loadingView: loadingScreen,
    onScreen: (view) => {
      const title = view.querySelector("h1")
      if (title) document.title = `${title.textContent} · Effect Router`
    },
  })

  // What the next project load does: a Ref the loader reads.
  const resetScenario = () => {
    document.querySelector<HTMLInputElement>('input[name="scenario"][value="success"]')!.checked = true
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scenario"]')) {
    input.addEventListener("change", () => run(Ref.set(scenario, input.value as Scenario)))
  }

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
    input.addEventListener("change", () => {
      localStorage.setItem(PREFERENCE_KEY, input.value)
      location.reload()
    })
  }

  // The cache's storage ------------------------------------------------------
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="storage"]')) {
    input.checked = input.value === storage
    input.addEventListener("change", () => {
      localStorage.setItem(STORAGE_KEY, input.value)
      location.reload()
    })
  }
  $("#clear-storage").addEventListener("click", () => {
    for (const area of [sessionStorage, localStorage]) {
      for (const key of Object.keys(area)) if (key.startsWith("effect-router:") && key !== STORAGE_KEY && key !== PREFERENCE_KEY) area.removeItem(key)
    }
    location.reload()
  })

  // Other ways to navigate ------------------------------------------------
  const told = $("#navigate-result")
  $("#via-navigation").addEventListener("click", () => {
    // Not the router's API: the browser's own, which the router hears like any other.
    const move = window.navigation.navigate(project.href({ id: orbitaId }))
    move.committed?.catch(() => undefined)
    move.finished?.catch(() => undefined)
  })
  $("#via-location").addEventListener("click", () => {
    location.href = project.href({ id: prismaId })
  })
  $("#via-router").addEventListener("click", () => {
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
  $("#via-back").addEventListener("click", () => run(router.back))
  $("#via-reload").addEventListener("click", () => run(router.reload))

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
  router.subscribe(status)
  return yield* Effect.never
})

Effect.runFork(
  program.pipe(
    Effect.scoped,
    Effect.provide(AppLayer),
    Effect.catchTag("NavigationUnsupported", (error) =>
      Effect.sync(() => {
        outlet.replaceChildren(heading("Navegador no compatible"), element("p", "view-description", error.message))
      })),
  ),
)
