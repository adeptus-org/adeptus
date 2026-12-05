import { Effect, Schema } from "effect"
import { Route, Router } from "./router"

const ProjectId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ProjectId"))
type ProjectId = typeof ProjectId.Type
type Artwork = "atlas" | "orbita" | "prisma"
const projectId = Schema.decodeUnknownSync(ProjectId)

interface ProjectCard {
  id: ProjectId
  artwork: Artwork
  title: string
  discipline: string
}

interface Project extends ProjectCard {
  summary: string
  year: number
}

const atlasId = projectId("e5696d41-50d9-4ee1-8dfe-44c16eca044d")

const projects: readonly Project[] = [
  {
    id: atlasId, artwork: "atlas", title: "Atlas", discipline: "Diseño editorial", year: 2025,
    summary: "Un atlas de recorridos a pie. Mapas plegables, tipografía de gran formato y un código de color para orientarse entre barrios.",
  },
  {
    id: projectId("732215c3-80d5-42c1-b515-10842e90b860"), artwork: "orbita", title: "Órbita", discipline: "Identidad visual", year: 2026,
    summary: "Una identidad flexible para un ciclo de cine. Cada proyección suma un círculo a una composición que cambia a lo largo de la temporada.",
  },
  {
    id: projectId("62f6c459-e617-40b8-8506-e77225feae2b"), artwork: "prisma", title: "Prisma", discipline: "Dirección de arte", year: 2024,
    summary: "Un sistema gráfico para una colección de objetos de vidrio. Los pliegues y las transparencias traducen la luz a formas impresas.",
  },
]

const projectNotes: Record<Artwork, readonly string[]> = {
  atlas: ["Seis recorridos trazados a partir de caminatas de campo.", "Edición a dos tintas sobre papel sin estucar."],
  orbita: ["Tres formatos de cartel comparten una sola retícula.", "El sistema se adapta a los títulos y los créditos de cada película."],
  prisma: ["Las fotografías se hicieron con luz natural y fondos translúcidos.", "Los cortes diagonales conectan las piezas de la colección."],
}

class ProjectFailure extends Schema.TaggedError<ProjectFailure>()("ProjectFailure", {
  presentation: Schema.Literals(["source", "destination"]),
  message: Schema.String,
}) {}

const savedNotes = Schema.Struct({ projectId: ProjectId, notes: Schema.Array(Schema.String) })

function takeScenario() {
  const selection = document.querySelector<HTMLInputElement>('input[name="scenario"]:checked')
  const scenario = selection?.value ?? "success"
  document.querySelector<HTMLInputElement>('input[name="scenario"][value="success"]')!.checked = true
  return scenario
}

const loadProject = Effect.fn("loadProject")(function*(id: ProjectId) {
  const scenario = takeScenario()
  yield* Effect.sleep("950 millis")
  const project = projects.find((candidate) => candidate.id === id.toLowerCase())
  if (!project || scenario === "destination") {
    return yield* new ProjectFailure({
      presentation: "destination",
      message: project ? `El servidor devolvió 404 al buscar ${project.title}.` : "El identificador es válido, pero ningún proyecto del catálogo lo utiliza (404).",
    })
  }
  if (scenario === "source") {
    return yield* new ProjectFailure({
      presentation: "source",
      message: `No se pudo abrir ${project.title}. Comprueba la conexión e inténtalo otra vez.`,
    })
  }
  return project
})

const catalog = Route.define("/", {
  id: "catalog",
  load: () => Effect.succeed(projects.map(({ id, artwork, title, discipline }) => ({ id, artwork, title, discipline }))),
  enter: "catalog-enter", exit: "catalog-exit",
})

const detail = Route.define("/projects/:id", {
  id: "project",
  params: Schema.Struct({ id: ProjectId }),
  load: ({ params }) => loadProject(params.id),
  onLoadError: (error: unknown) => error instanceof ProjectFailure ? error.presentation : "destination",
  enter: "project-enter", exit: "project-exit",
})

const router = Router.make({ routes: [catalog, detail] })
const view = document.querySelector<HTMLElement>("#view")!
const pathLabel = document.querySelector<HTMLElement>("#current-path")!
const transportLabel = document.querySelector<HTMLElement>("#transport")!
const restorationLabel = document.querySelector<HTMLElement>("#restoration")!

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const result = document.createElement(tag)
  result.className = className
  if (text !== undefined) result.textContent = text
  return result
}

function heading(text: string) {
  const h1 = element("h1", "view-title", text)
  h1.tabIndex = -1
  return h1
}

function projectArt(id: Artwork) {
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

const updateLinkStates: Array<() => void> = []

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
  retry.addEventListener("click", () => { void router.link(href, key).retry() })
  feedback.append(message, retry)
  container.append(feedback)

  updateLinkStates.push(() => {
    const link = router.link(href, key)
    const text = link.status === "loading" ? "Cargando proyecto…" : link.error ?? ""
    if (message.textContent !== text) message.textContent = text
    container.dataset.status = link.status
    message.toggleAttribute("data-error", link.status === "error")
    feedback.hidden = link.status === "idle"
    if (link.status !== "error" && document.activeElement === retry) anchor.focus({ preventScroll: true })
    retry.hidden = link.status !== "error"
  })
}

function catalogView(cards: readonly ProjectCard[]) {
  const intro = element("header", "view-heading")
  intro.append(heading("Proyectos"), element("p", "view-description", "Selecciona un proyecto para abrir su ficha."))
  const list = element("ul", "project-list")
  for (const card of cards) {
    const item = element("li", "project-card")
    item.dataset.project = card.artwork
    const link = makeLink(detail.href({ id: card.id }), `catalogo-${card.artwork}`, "project-link")
    const copy = element("span", "project-copy")
    copy.append(element("strong", "project-title", card.title), element("span", "project-subtitle", card.discipline))
    link.append(projectArt(card.artwork), copy, arrow())
    item.append(link)
    attachLinkFeedback(item, link)
    list.append(item)
  }
  const recent = element("div", "recent-project")
  const recentLink = makeLink(detail.href({ id: atlasId }), "reciente-atlas", "recent-link", "Atlas")
  recentLink.append(arrow())
  recent.append(element("span", "recent-label", "Acceso rápido"), recentLink)
  attachLinkFeedback(recent, recentLink)
  view.append(intro, list, recent)
}

function backLink() {
  return makeLink(catalog.href(), "volver", "back-link", "← Todos los proyectos")
}

function detailView(project: Project, entryView: unknown, controller: AbortController) {
  const hero = element("div", "detail-hero")
  const intro = element("header", "view-heading")
  intro.append(heading(project.title), element("p", "view-description", project.discipline))
  hero.append(projectArt(project.artwork), intro)
  const body = element("div", "detail-body")
  const meta = element("dl", "detail-meta")
  const year = element("div", "")
  year.append(element("dt", "meta-label", "Año"), element("dd", "meta-value", String(project.year)))
  meta.append(year)
  body.append(element("h2", "detail-heading", "Resumen"), element("p", "detail-summary", project.summary), meta)
  const notes = element("section", "notes-section")
  const notesHeading = element("h2", "notes-title", "Notas del proyecto")
  const notesContent = element("div", "notes-content")
  notesContent.setAttribute("aria-live", "polite")
  notes.append(notesHeading, notesContent)
  view.append(backLink(), hero, body, notes)

  function showNotes(items: readonly string[]) {
    const list = element("ul", "note-list")
    for (const item of items) list.append(element("li", "note-item", item))
    notesContent.replaceChildren(list)
  }

  if (Schema.is(savedNotes)(entryView) && entryView.projectId === project.id) {
    showNotes(entryView.notes)
    return
  }
  notesContent.append(element("span", "notes-pending", "Cargando notas…"))
  const request = Effect.as(Effect.sleep("1.4 seconds"), projectNotes[project.artwork])
  void Effect.runPromise(request, { signal: controller.signal }).then((items) => {
    if (controller.signal.aborted) return
    showNotes(items)
    router.updateEntry({ projectId: project.id, notes: items })
  }).catch(() => {
    if (!controller.signal.aborted) notesContent.textContent = "No se pudieron cargar las notas."
  })
}

function errorView(current: ReturnType<typeof router.getSnapshot>["current"]) {
  const section = element("div", "route-error")
  const invalidId = current.routeId === "project" && current.errorKind === "invalid-params"
  const title = invalidId ? "Identificador de proyecto inválido" : "Proyecto no disponible"
  const message = invalidId
    ? "La dirección necesita un UUID válido para identificar el proyecto."
    : current.error ?? "No se pudo abrir esta página."
  section.append(heading(title), element("p", "view-description", message))
  if (current.retryable) {
    const retry = element("button", "retry-button", "Reintentar")
    retry.type = "button"
    retry.addEventListener("click", () => { void router.retry() })
    section.append(retry)
  }
  view.append(backLink(), section)
}

let displayed: ReturnType<typeof router.getSnapshot>["current"] | undefined
let mounted = false
let notesController: AbortController | undefined
function render() {
  const snapshot = router.getSnapshot()
  const current = snapshot.current
  pathLabel.textContent = location.pathname + location.search + location.hash
  transportLabel.textContent = snapshot.transport === "navigation" ? "Navigation API" : "History API"
  restorationLabel.textContent = current.status === "loading" ? "Cargando" :
    snapshot.restored ? "Restaurada del historial" : current.status === "error" ? "Error de carga" : "Cargada"

  if (current !== displayed) {
    const moveFocus = mounted && current.status !== "loading"
    notesController?.abort()
    displayed = current
    updateLinkStates.length = 0
    view.replaceChildren()
    view.dataset.route = current.routeId
    if (current.status === "error") {
      errorView(current)
    } else if (current.status === "loading") {
      const label = current.routeId === "catalog" ? "Cargando proyectos…" : "Cargando proyecto…"
      const status = element("p", "view-loading", label)
      status.setAttribute("role", "status")
      view.append(status)
    } else if (current.routeId === "catalog") {
      catalogView(current.data as ProjectCard[])
    } else {
      notesController = new AbortController()
      detailView(current.data as Project, snapshot.view, notesController)
    }
    const title = view.querySelector("h1")
    if (title) {
      document.title = `${title.textContent} · Effect Router`
      if (moveFocus) title.focus({ preventScroll: true })
      mounted = true
    }
  }
  for (const update of updateLinkStates) update()
}

document.querySelector<HTMLAnchorElement>(".brand")!.href = catalog.href()
router.subscribe(render)
void router.start().then(render)
