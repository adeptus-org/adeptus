import { Cause, Context, Effect, Layer, Ref, Schema } from "effect"
import { Router } from "./router"
import type { RouterService, RouterState, Screen } from "./router"
import { NavigationBackend } from "./router"
import { atlasId, NextScenario, ProjectApi, ProjectId } from "./demo/api"
import type { Project, ProjectCard, Scenario } from "./demo/api"
import { catalog, project, routes } from "./demo/routes"
import type { AppRoute } from "./demo/routes"

// Wiring --------------------------------------------------------------------

class AppRouter extends Context.Service<AppRouter, RouterService<AppRoute>>()("demo/AppRouter") {}

type Preference = "auto" | "native" | "emulated"
const PREFERENCE_KEY = "effect-router:commit"
const stored = localStorage.getItem(PREFERENCE_KEY)
const preference: Preference = stored === "native" || stored === "emulated" ? stored : "auto"

const Services = ProjectApi.fake().pipe(Layer.provideMerge(NextScenario.layer))
const AppLayer = Layer.effect(AppRouter, Router.make({ routes })).pipe(
  Layer.provide(NavigationBackend.layerBrowser(preference === "auto" ? undefined : preference)),
  Layer.provideMerge(Services),
)

const orbitaId = Schema.decodeUnknownSync(ProjectId)("732215c3-80d5-42c1-b515-10842e90b860")
const prismaId = Schema.decodeUnknownSync(ProjectId)("62f6c459-e617-40b8-8506-e77225feae2b")

// The page ------------------------------------------------------------------

const view = document.querySelector<HTMLElement>("#view")!
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const result = document.createElement(tag)
  result.className = className
  if (text !== undefined) result.textContent = text
  return result
}

function heading(text: string) {
  const h1 = element("h1", "view-title", text)
  h1.tabIndex = -1
  h1.dataset.routerFocus = ""
  return h1
}

function projectArt(id: ProjectCard["artwork"]) {
  const art = element("span", `project-art art-${id}`)
  art.setAttribute("aria-hidden", "true")
  art.append(element("i", ""), element("i", ""), element("i", ""))
  return art
}

function makeLink(href: string, key: string, className: string, text?: string) {
  const anchor = element("a", className, text)
  anchor.href = href
  anchor.dataset.routerLink = key
  return anchor
}

function arrow() {
  const mark = element("span", "project-action", "→")
  mark.setAttribute("aria-hidden", "true")
  return mark
}

const program = Effect.gen(function*() {
  const router = yield* AppRouter
  const scenario = yield* NextScenario
  const api = yield* ProjectApi
  const run = Effect.runForkWith(yield* Effect.context<AppRouter | NextScenario | ProjectApi>())

  // The scenario is a Ref the loader reads, not a radio it looks up in the DOM.
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scenario"]')) {
    input.addEventListener("change", () => run(Ref.set(scenario, input.value as Scenario)))
  }
  const resetScenario = () => {
    document.querySelector<HTMLInputElement>('input[name="scenario"][value="success"]')!.checked = true
  }

  // The commit mode -------------------------------------------------------
  const native = NavigationBackend.hasNativePrecommit()
  $("#mode").textContent = router.mode === "native" ? "nativo" : "emulado"
  $("#mode").className = router.mode === "native" ? "mode-native" : ""
  $("#mode-explained").textContent = router.mode === "native"
    ? "Este navegador tiene NavigationPrecommitController: cada navegación espera sus datos en un precommitHandler, y el navegador muestra su propio indicador de carga."
    : native
    ? "Emulación forzada: el evento navigate se cancela con preventDefault(), se cargan los datos y se navega otra vez con una marca en info."
    : "Este navegador no tiene precommitHandler (Safari): el evento navigate se cancela con preventDefault(), se cargan los datos y se navega otra vez con una marca en info."
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="commit"]')) {
    input.checked = input.value === preference
    if (input.value === "native" && !native) input.disabled = true
    input.addEventListener("change", () => {
      localStorage.setItem(PREFERENCE_KEY, input.value)
      location.reload()
    })
  }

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

  // Links that say how their navigation went ------------------------------
  const linkUpdates: Array<(state: RouterState<AppRoute>) => void> = []

  function attachLinkFeedback(container: HTMLElement, anchor: HTMLAnchorElement) {
    const href = anchor.getAttribute("href")!
    const key = anchor.dataset.routerLink!
    const feedback = element("div", "card-feedback")
    const message = element("span", "feedback-message")
    const retry = element("button", "retry-button", "Reintentar")
    message.setAttribute("role", "status")
    message.id = `status-${key}`
    anchor.setAttribute("aria-describedby", message.id)
    retry.type = "button"
    retry.hidden = true
    retry.addEventListener("click", () => run(Effect.ignore(router.navigate(href, { key }))))
    feedback.append(message, retry)
    container.append(feedback)
    linkUpdates.push((state) => {
      const link = router.link(state, href, key)
      const text = link.status === "loading" ? "Cargando proyecto…" : link.error?.message ?? ""
      if (message.textContent !== text) message.textContent = text
      container.dataset.status = link.status
      message.toggleAttribute("data-error", link.status === "error")
      feedback.hidden = link.status === "idle"
      if (link.status !== "error" && document.activeElement === retry) anchor.focus({ preventScroll: true })
      retry.hidden = link.status !== "error"
    })
  }

  // Screens ---------------------------------------------------------------
  function catalogView(cards: ReadonlyArray<ProjectCard>, query: string) {
    const intro = element("header", "view-heading")
    intro.append(heading("Proyectos"), element("p", "view-description", "Selecciona un proyecto para abrir su ficha."))

    // A GET form: its submission is a navigate event like any link.
    const form = element("form", "search")
    form.method = "get"
    form.action = catalog.href()
    const input = element("input", "")
    input.name = "q"
    input.placeholder = "Buscar por título"
    input.value = query
    form.append(input, element("button", "", "Buscar"))

    const list = element("ul", "project-list")
    for (const card of cards) {
      const item = element("li", "project-card")
      item.dataset.project = card.artwork
      const link = makeLink(project.href({ id: card.id }), `catalogo-${card.artwork}`, "project-link")
      const copy = element("span", "project-copy")
      copy.append(element("strong", "project-title", card.title), element("span", "project-subtitle", card.discipline))
      link.append(projectArt(card.artwork), copy, arrow())
      item.append(link)
      attachLinkFeedback(item, link)
      list.append(item)
    }
    if (!cards.length) list.append(element("li", "view-description", "Ningún proyecto coincide."))

    const recent = element("div", "recent-project")
    const recentLink = makeLink(project.href({ id: atlasId }), "reciente-atlas", "recent-link", "Atlas")
    recentLink.append(arrow())
    recent.append(element("span", "recent-label", "Acceso rápido"), recentLink)
    attachLinkFeedback(recent, recentLink)

    // Anchors: a jump within the page while a project loads must not stop the load.
    const anchors = element("nav", "anchors")
    anchors.append(makeLink("#final", "ancla-final", "", "Ir al final de la página ↓"))
    const filler = element("section", "filler")
    for (let i = 1; i <= 12; i++) {
      filler.append(element("p", "", `Párrafo ${i} de relleno, para que la página sea larga y el scroll se note al volver con Atrás.`))
    }
    const end = element("h2", "detail-heading", "Final de la página")
    end.id = "final"
    filler.append(end, makeLink("#", "ancla-arriba", "", "Volver arriba ↑"))
    view.append(intro, form, list, recent, anchors, filler)
  }

  function backLink() {
    return makeLink(catalog.href(), "volver", "back-link", "← Todos los proyectos")
  }

  function detailView(data: Project, saved: unknown) {
    const hero = element("div", "detail-hero")
    const intro = element("header", "view-heading")
    intro.append(heading(data.title), element("p", "view-description", data.discipline))
    hero.append(projectArt(data.artwork), intro)

    const body = element("div", "detail-body")
    const meta = element("dl", "detail-meta")
    const year = element("div", "")
    year.append(element("dt", "meta-label", "Año"), element("dd", "meta-value", String(data.year)))
    const favorite = element("div", "")
    favorite.append(element("dt", "meta-label", "Favorito"), element("dd", "meta-value", data.favorite ? "Sí" : "No"))
    meta.append(year, favorite)

    // A POST form: the loader receives its body as formData.
    const form = element("form", "search")
    form.method = "post"
    form.action = project.href({ id: data.id })
    const intent = element("input", "")
    intent.type = "hidden"
    intent.name = "intent"
    intent.value = "favorite"
    form.append(intent, element("button", "", data.favorite ? "Quitar de favoritos" : "Marcar como favorito"))
    body.append(element("h2", "detail-heading", "Resumen"), element("p", "detail-summary", data.summary), meta, form)

    // Ephemeral UI: whether the notes are open is kept in the history entry
    // (router.setView), so Back and Forward find it as it was. The notes themselves
    // are data, loaded for this screen only (router.forScreen).
    const notes = element("details", "notes-section")
    notes.open = typeof saved === "object" && saved !== null && "notesOpen" in saved && saved.notesOpen === true
    notes.append(element("summary", "notes-title", "Notas del proyecto"))
    const notesContent = element("div", "notes-content")
    notesContent.setAttribute("aria-live", "polite")
    notesContent.append(element("span", "notes-pending", "Cargando notas…"))
    notes.append(notesContent)
    notes.addEventListener("toggle", () => run(router.setView({ notesOpen: notes.open })))
    view.append(backLink(), hero, body, notes)

    run(router.forScreen(
      api.notes(data.artwork).pipe(
        Effect.tap((items) =>
          Effect.sync(() => {
            const list = element("ul", "note-list")
            for (const item of items) list.append(element("li", "note-item", item))
            notesContent.replaceChildren(list)
          })
        ),
      ),
    ))
  }

  function errorView(screen: Extract<Screen<AppRoute>, { _tag: "Failed" | "Invalid" | "NotFound" }>) {
    const section = element("div", "route-error")
    let title = "No se pudo abrir esta página"
    let detail: string = screen.error.message
    if (screen._tag === "Invalid") {
      title = "Identificador de proyecto inválido"
      detail = "La dirección necesita un UUID válido para identificar el proyecto."
    } else if (screen._tag === "NotFound") {
      title = "Página no encontrada"
    } else if (screen.routeId === "project") {
      // Narrowed: screen.error is LoadError<ProjectFailure>.
      title = "Proyecto no disponible"
      if (screen.error._tag === "LoadDefect") detail = `${screen.error.message} ${Cause.pretty(screen.error.cause)}`
    }
    section.append(heading(title), element("p", "view-description", detail))
    if (screen._tag === "Failed") {
      const retry = element("button", "retry-button", "Reintentar")
      retry.type = "button"
      retry.addEventListener("click", () => run(router.reload))
      section.append(retry)
    }
    view.append(backLink(), section)
  }

  let displayed: Screen<AppRoute> | undefined
  function render(state: RouterState<AppRoute>) {
    const screen = state.screen
    $("#current-path").textContent = location.pathname + location.search + location.hash
    $("#source").textContent = { network: "red", cache: "cache", "stale-cache": "cache vieja, revalidando" }[state.source]
    $("#pending").textContent = state.pending
      ? `cargando ${state.pending.href}`
      : screen._tag === "Loading"
      ? "cargando"
      : "listo"
    if (state.linkFailure || state.screen !== displayed) resetScenario()

    if (screen !== displayed) {
      displayed = screen
      linkUpdates.length = 0
      view.replaceChildren()
      view.dataset.route = screen.routeId ?? "none"
      if (screen._tag === "Failed" || screen._tag === "Invalid" || screen._tag === "NotFound") errorView(screen)
      else if (screen._tag === "Loading") {
        const status = element("p", "view-loading", screen.routeId === "catalog" ? "Cargando proyectos…" : "Cargando proyecto…")
        status.setAttribute("role", "status")
        view.append(status)
      } else if (screen.routeId === "catalog") {
        catalogView(screen.data, new URL(location.href).searchParams.get("q") ?? "")
      } else detailView(screen.data, state.view)
      const title = view.querySelector("h1")
      if (title) document.title = `${title.textContent} · Effect Router`
    }
    for (const update of linkUpdates) update(state)
  }

  document.querySelector<HTMLAnchorElement>(".brand")!.href = catalog.href()
  router.subscribe(render)
  render(router.snapshot())
  return yield* Effect.never
})

Effect.runFork(
  program.pipe(
    Effect.provide(AppLayer),
    Effect.catchTag("NavigationUnsupported", (error) =>
      Effect.sync(() => {
        view.replaceChildren(heading("Navegador no compatible"), element("p", "view-description", error.message))
      })),
  ),
)
