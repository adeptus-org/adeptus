import { Cause } from "effect"
import type { ResourceState } from "../router"
import type { ErrorViewProps, ViewProps, ViewTools } from "../router/web"
import type { Activity, Project, ProjectCard, ProjectFailure, ProjectId } from "./api"

// Building blocks -------------------------------------------------------------

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const result = document.createElement(tag)
  result.className = className
  if (text !== undefined) result.textContent = text
  return result
}

export function heading(text: string) {
  const h1 = element("h1", "view-title", text)
  h1.tabIndex = -1
  h1.dataset.routerFocus = ""
  return h1
}

function fragment(...nodes: Array<Node>) {
  const result = document.createDocumentFragment()
  result.append(...nodes)
  return result
}

function projectArt(id: ProjectCard["artwork"]) {
  const art = element("span", `project-art art-${id}`)
  art.setAttribute("aria-hidden", "true")
  art.append(element("i", ""), element("i", ""), element("i", ""))
  return art
}

function link(href: string, key: string, className: string, text?: string) {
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

export function backLink() {
  return link("/", "volver", "back-link", "← Todos los proyectos")
}

/** A link that says how its navigation is going, under it. */
function withFeedback(tools: ViewTools, container: HTMLElement, anchor: HTMLAnchorElement) {
  const href = anchor.getAttribute("href")!
  const key = anchor.dataset.routerLink!
  const feedback = element("div", "card-feedback")
  const message = element("span", "feedback-message")
  const retry = element("button", "retry-button", "Reintentar")
  message.setAttribute("role", "status")
  message.id = `status-${key}`
  anchor.setAttribute("aria-describedby", message.id)
  retry.type = "button"
  retry.style.visibility = "hidden"
  retry.addEventListener("click", () => tools.navigate(href, { key }))
  feedback.append(message, retry)
  container.append(feedback)
  tools.linkState(href, key, (state) => {
    message.textContent = state.status === "loading" ? "Cargando proyecto…" : state.message ?? ""
    container.dataset.status = state.status
    message.toggleAttribute("data-error", state.status === "error")
    // Hidden, not removed: the line stays, so the card keeps its height.
    feedback.toggleAttribute("data-idle", state.status === "idle")
    if (state.status !== "error" && document.activeElement === retry) anchor.focus({ preventScroll: true })
    retry.style.visibility = state.status === "error" ? "visible" : "hidden"
  })
}

// The catalog -----------------------------------------------------------------

export function catalogView(props: ViewProps<{}, ReadonlyArray<ProjectCard>, {}, never>, hrefOf: (id: ProjectId) => string) {
  const intro = element("header", "view-heading")
  intro.append(heading("Proyectos"), element("p", "view-description", "Selecciona un proyecto para abrir su ficha."))

  // A GET form: its submission is a navigate event like any link.
  const form = element("form", "search")
  form.method = "get"
  form.action = "/"
  const input = element("input", "")
  input.name = "q"
  input.placeholder = "Buscar por título"
  input.value = props.url.searchParams.get("q") ?? ""
  form.append(input, element("button", "", "Buscar"))

  const list = element("ul", "project-list")
  const titles = new Map<string, HTMLElement>()
  for (const card of props.data) {
    const item = element("li", "project-card")
    item.dataset.project = card.artwork
    const anchor = link(hrefOf(card.id), `catalogo-${card.artwork}`, "project-link")
    const copy = element("span", "project-copy")
    const title = element("strong", "project-title", card.title)
    titles.set(card.id, title)
    copy.append(title, element("span", "project-subtitle", card.discipline))
    // The artwork travels into the project's page as it opens (data-router-flight),
    // and the link says its phase on itself (data-navigation), for the CSS to animate.
    const art = projectArt(card.artwork)
    art.dataset.routerFlight = "project-art"
    anchor.append(art, copy, arrow())
    item.append(anchor)
    withFeedback(props, item, anchor)
    list.append(item)
  }
  if (!props.data.length) list.append(element("li", "view-description", "Ningún proyecto coincide."))
  // The list loaded again where it stands (a change made it old): the titles follow.
  props.onUpdate((next) => {
    for (const card of next.data) {
      const title = titles.get(card.id)
      if (title && title.textContent !== card.title) title.textContent = card.title
    }
  })

  // Anchors: a jump within the page while a project loads must not stop the load.
  const anchors = element("nav", "anchors")
  anchors.append(link("#final", "ancla-final", "", "Ir al final de la página ↓"))
  const filler = element("section", "filler")
  for (let i = 1; i <= 12; i++) {
    filler.append(element("p", "", `Párrafo ${i} de relleno, para que la página sea larga y el scroll se note al volver con Atrás.`))
  }
  const end = element("h2", "detail-heading", "Final de la página")
  end.id = "final"
  filler.append(end, link("#", "ancla-arriba", "", "Volver arriba ↑"))
  return fragment(intro, form, list, anchors, filler)
}

// A project -------------------------------------------------------------------

export type ProjectSection = "notes" | "members"
export interface ProjectVisit {
  readonly open: ReadonlyArray<ProjectSection>
}
export type ProjectResources = {
  readonly notes: ResourceState<ReadonlyArray<string>, never>
  readonly members: ResourceState<ReadonlyArray<string>, never>
}

/**
 * The project's layout: its head, its tabs and a draft of the reader's own, and the
 * outlet its pages are drawn in. It is drawn once per project: moving between its
 * tabs leaves it as it is, the draft included, and only its outlet changes.
 */
export function projectLayoutView(props: ViewProps<{ readonly id: ProjectId }, Project, {}, never>) {
  const hero = element("div", "detail-hero")
  const intro = element("header", "view-heading")
  const title = element("h1", "view-title", props.data.title)
  intro.append(title, element("p", "view-description", props.data.discipline))
  // Where the catalog's artwork lands.
  const art = projectArt(props.data.artwork)
  art.style.viewTransitionName = "project-art"
  hero.append(art, intro)

  const base = `/projects/${props.params.id}`
  const tabs = element("nav", "tabs")
  tabs.setAttribute("aria-label", "Secciones del proyecto")
  const details = link(base, "tab-detalles", "tab", "Detalles")
  const edit = link(`${base}/editar`, "tab-editar", "tab", "Editar título")
  tabs.append(details, edit)

  // The reader's own state, which no route knows of: it stays while the tabs change.
  const draft = element("label", "draft")
  const area = element("textarea", "")
  area.name = "draft"
  area.rows = 2
  area.placeholder = "Escribe algo y cambia de pestaña: sigue aquí."
  draft.append(element("span", "draft-label", "Borrador local del layout (no se guarda)"), area)

  const outlet = element("section", "layout-outlet")
  outlet.dataset.routerOutlet = ""

  // The title is the layout's data: changed on the edit page, it changes here, in place.
  props.onUpdate((next) => {
    title.textContent = next.data.title
  })
  props.onPage((page) => {
    details.toggleAttribute("aria-current", page.routeId === "project")
    edit.toggleAttribute("aria-current", page.routeId === "project-edit")
  })
  return fragment(backLink(), hero, tabs, draft, outlet)
}

/** "Detalles", under the project's layout. */
export function projectView(props: ViewProps<{ readonly id: ProjectId }, Project, ProjectResources, ProjectVisit>) {
  const data = props.data
  const body = element("div", "detail-body")
  const meta = element("dl", "detail-meta")
  const year = element("div", "")
  year.append(element("dt", "meta-label", "Año"), element("dd", "meta-value", String(data.year)))
  const favorite = element("div", "")
  const favoriteValue = element("dd", "meta-value", data.favorite ? "Sí" : "No")
  favorite.append(element("dt", "meta-label", "Favorito"), favoriteValue)
  meta.append(year, favorite)

  // An action: a plain POST form whose button is named `intent`. The router runs the
  // route's `favorite` action; the URL and the history stay where they are.
  const form = element("form", "search")
  form.method = "post"
  form.action = props.url.pathname
  const toggle = element("button", "", data.favorite ? "Quitar de favoritos" : "Marcar como favorito")
  toggle.name = "intent"
  toggle.value = "favorite"
  const favoriteStatus = element("span", "action-status", "")
  favoriteStatus.setAttribute("role", "status")
  form.append(toggle, favoriteStatus)
  props.actionState("favorite", (state) => {
    toggle.toggleAttribute("aria-busy", state.status === "pending")
    favoriteStatus.textContent = state.status === "pending" ? "Guardando…" : state.message ?? ""
    favoriteStatus.toggleAttribute("data-error", state.status === "error")
  })
  const summaryHeading = element("h2", "detail-heading", "Resumen")
  summaryHeading.tabIndex = -1
  summaryHeading.dataset.routerFocus = ""
  body.append(summaryHeading, element("p", "detail-summary", data.summary), meta, form)

  // Resources: drawn as they arrive. Visit: which sections are open, kept in the
  // history entry, so Back and Forward find them as the user left them.
  const sections: Record<ProjectSection, { details: HTMLDetailsElement; content: HTMLElement }> = {
    notes: section("Notas del proyecto"),
    members: section("Equipo"),
  }
  const open = new Set(props.visit?.open ?? [])
  for (const [name, { details }] of Object.entries(sections) as Array<[ProjectSection, { details: HTMLDetailsElement }]>) {
    details.dataset.section = name
    details.open = open.has(name)
    details.addEventListener("toggle", () => {
      const now = (Object.keys(sections) as Array<ProjectSection>).filter((key) => sections[key].details.open)
      props.setVisit({ open: now })
    })
  }

  const showResources = (resources: ProjectResources) => {
    showList(sections.notes.content, resources.notes, "Cargando notas…")
    showList(sections.members.content, resources.members, "Cargando equipo…")
  }
  showResources(props.resources)
  props.onUpdate((next) => {
    // The data can change in place too: loaded again behind what was kept, or
    // changed under its key by another route.
    favoriteValue.textContent = next.data.favorite ? "Sí" : "No"
    toggle.textContent = next.data.favorite ? "Quitar de favoritos" : "Marcar como favorito"
    showResources(next.resources)
  })

  return fragment(body, sections.notes.details, sections.members.details)
}

function section(title: string) {
  const details = element("details", "notes-section")
  const content = element("div", "notes-content")
  content.setAttribute("aria-live", "polite")
  details.append(element("summary", "notes-title", title), content)
  return { details, content }
}

function showList(into: HTMLElement, state: ResourceState<ReadonlyArray<string>, never>, pending: string) {
  const status = state._tag
  if (into.dataset.state === status) return
  into.dataset.state = status
  if (status === "Loading") return into.replaceChildren(element("span", "resource-state", pending))
  if (status === "Failed") {
    const failed = element("span", "resource-state", state.error.message)
    failed.toggleAttribute("data-error", true)
    return into.replaceChildren(failed)
  }
  const list = element("ul", "note-list")
  for (const item of state.value) list.append(element("li", "note-item", item))
  into.replaceChildren(list)
}

/** The child page: it changes the project's title in the store, under the key
 * the project page shares. Back then shows the new title there at once. Sending the
 * change to the API is the part that comes later. */
export function projectEditView(props: ViewProps<{ readonly id: ProjectId }, Project, {}, never>) {
  const intro = element("header", "")
  const title = element("h2", "detail-heading", "Editar título")
  title.tabIndex = -1
  title.dataset.routerFocus = ""
  intro.append(
    title,
    element(
      "p",
      "view-description",
      `Clave en el cache: ${props.dataKey}. El encabezado es del layout y comparte esta clave: el cambio se ve ahí al instante, y en el catálogo al volver.`,
    ),
  )
  // An action, as a plain form: it works the same posted by the browser to a server.
  const form = element("form", "search")
  form.method = "post"
  form.action = props.url.pathname
  const input = element("input", "")
  input.name = "title"
  input.value = props.data.title
  input.setAttribute("aria-label", "Título")
  const save = element("button", "", "Guardar")
  save.name = "intent"
  save.value = "rename"
  form.append(input, save)
  const note = element("p", "action-status", "")
  note.setAttribute("role", "status")
  props.actionState("rename", (state) => {
    save.disabled = state.status === "pending"
    note.toggleAttribute("data-error", state.status === "error")
    note.textContent = state.status === "pending"
      ? `Guardando «${state.input?.title ?? ""}»… El encabezado ya lo muestra.`
      : state.message ?? ""
  })
  return fragment(intro, form, note)
}

export function projectErrorView(props: ErrorViewProps<ProjectFailure>) {
  const error = props.error
  let title = "Proyecto no disponible"
  let detail = error.message
  if (error._tag === "InvalidRouteParams") {
    title = "Identificador de proyecto inválido"
    detail = "La dirección necesita un UUID válido para identificar el proyecto."
  } else if (error._tag === "LoadDefect") {
    detail = `${error.message} ${Cause.pretty(error.cause)}`
  }
  // error._tag === "LoadFailed": error.error is a ProjectFailure, typed.
  return errorScreen(title, detail, props.retry)
}

// Activity, committed immediately ------------------------------------------------

export function activityView(props: ViewProps<{}, Activity, {}, never>) {
  const intro = element("header", "view-heading")
  intro.append(
    heading("Actividad"),
    element(
      "p",
      "view-description",
      "commit: \"immediate\" y freshness: \"http\". La respuesta dice Cache-Control: max-age=3, stale-while-revalidate=20, con ETag.",
    ),
  )
  const generated = element("p", "activity-generated", "")
  const list = element("ul", "activity-list")
  const show = (data: Activity) => {
    generated.textContent = `Generada por el servidor a las ${data.generatedAt}`
    list.replaceChildren(...data.items.map((item) => {
      const row = element("li", "")
      row.append(element("time", "", item.when), element("span", "", item.what))
      return row
    }))
  }
  show(props.data)
  props.onUpdate((next) => show(next.data))
  return fragment(backLink(), intro, generated, list)
}

export function activityLoadingView() {
  const intro = element("header", "view-heading")
  intro.append(heading("Actividad"), element("p", "view-description", "Cargando la actividad…"))
  const skeleton = element("div", "activity-skeleton")
  skeleton.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "mid", "wide"]) skeleton.append(element("div", `skeleton ${width}`))
  return fragment(backLink(), intro, skeleton)
}

/** The first screen of a project reached by its address with nothing kept: its
 * shape, before its data. */
export function projectLoadingView() {
  const hero = element("div", "detail-hero")
  hero.setAttribute("aria-hidden", "true")
  const art = element("span", "project-art skeleton-art")
  const lines = element("div", "view-heading")
  lines.append(element("div", "skeleton wide"), element("div", "skeleton mid"))
  hero.append(art, lines)
  const body = element("div", "detail-body")
  body.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "wide", "mid"]) body.append(element("div", `skeleton ${width}`))
  const status = element("p", "view-loading", "Cargando proyecto…")
  status.setAttribute("role", "status")
  return fragment(backLink(), hero, body, status)
}

// Shared screens ----------------------------------------------------------------

export function errorScreen(title: string, detail: string, retry: (() => void) | null) {
  const box = element("div", "route-error")
  box.append(heading(title), element("p", "view-description", detail))
  if (retry) {
    const button = element("button", "retry-button", "Reintentar")
    button.type = "button"
    button.addEventListener("click", retry)
    box.append(button)
  }
  return fragment(backLink(), box)
}

export function loadingScreen() {
  const status = element("p", "view-loading", "Cargando…")
  status.setAttribute("role", "status")
  return status
}
