import { Cause } from "effect"
import type { ProjectSection } from "./routes"
import type { ResourceState } from "../router"
import type { ErrorViewProps, ViewProps, ViewTools } from "../router/web"
import type { Project, ProjectCard, ProjectFailure, ProjectId } from "./api"

// Building blocks -------------------------------------------------------------

/**
 * The demo's building blocks, over a document: the page's in a browser, the
 * request's own on a server (`ViewTools.document`). Each view takes them from its
 * props, so it never reads the global `document`, and two requests drawn at once on a
 * server never share one.
 */
export const dom = (document: Document) => {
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

  function backLink() {
    return link("/", "volver", "back-link", "← Todos los proyectos")
  }

  /** A link that says how its navigation is going, under it. */
  function withFeedback(tools: ViewTools, container: HTMLElement, anchor: HTMLAnchorElement, signal: AbortSignal) {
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
    retry.addEventListener("click", () => tools.navigate(href, { key }), { signal })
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
    }, signal)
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


  function errorScreen(title: string, detail: string, retry: (() => void) | null) {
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

  function loadingScreen() {
    const status = element("p", "view-loading", "Cargando…")
    status.setAttribute("role", "status")
    return status
  }
  return { element, heading, fragment, projectArt, link, arrow, backLink, withFeedback, section, showList, errorScreen, loadingScreen }
}
export type Dom = ReturnType<typeof dom>

// The catalog -----------------------------------------------------------------

export function catalogView(
  props: ViewProps<{}, ReadonlyArray<ProjectCard>, {}, { readonly q?: string | undefined }>,
  hrefOf: (id: ProjectId) => string,
) {
  const { element, heading, fragment, projectArt, link, arrow, withFeedback } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(heading("Proyectos"), element("p", "view-description", "Selecciona un proyecto para abrir su ficha."))

  // A GET form: its submission is a navigate event like any link.
  const form = element("form", "search")
  form.method = "get"
  form.action = "/"
  const input = element("input", "")
  input.name = "q"
  input.placeholder = "Buscar por título"
  input.value = props.search.q ?? ""
  form.append(input, element("button", "", "Buscar"))

  const list = element("ul", "project-list")
  const makeRow = (card: ProjectCard) => {
    const item = element("li", "project-card")
    const lifetime = new AbortController()
    item.dataset.project = card.artwork
    const anchor = link(hrefOf(card.id), `catalogo-${card.artwork}`, "project-link")
    const copy = element("span", "project-copy")
    const title = element("strong", "project-title", card.title)
    const subtitle = element("span", "project-subtitle", card.discipline)
    copy.append(title, subtitle)
    const art = projectArt(card.artwork)
    art.dataset.routerFlight = "project-art"
    anchor.append(art, copy, arrow())
    item.append(anchor)
    withFeedback(props, item, anchor, lifetime.signal)
    return { item, title, subtitle, lifetime }
  }
  const rows = new Map<string, ReturnType<typeof makeRow>>()
  const empty = element("li", "view-description", "Ningún proyecto coincide.")
  const show = (cards: ReadonlyArray<ProjectCard>) => {
    const ids = new Set<string>(cards.map((card) => card.id))
    for (const [id, row] of rows) {
      if (ids.has(id)) continue
      row.lifetime.abort()
      row.item.remove()
      rows.delete(id)
    }
    if (cards.length) empty.remove()
    else if (!empty.parentNode) list.append(empty)
    for (const [index, card] of cards.entries()) {
      let row = rows.get(card.id)
      if (!row || row.item.dataset.project !== card.artwork) {
        row?.lifetime.abort()
        row?.item.remove()
        row = makeRow(card)
        rows.set(card.id, row)
      }
      if (row.title.textContent !== card.title) row.title.textContent = card.title
      if (row.subtitle.textContent !== card.discipline) row.subtitle.textContent = card.discipline
      const at = list.children.item(index)
      if (at !== row.item) list.insertBefore(row.item, at)
    }
  }
  props.signal.addEventListener("abort", () => {
    for (const row of rows.values()) row.lifetime.abort()
  }, { once: true })
  show(props.data)
  props.onUpdate((next) => show(next.data))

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

export type ProjectResources = {
  readonly notes: ResourceState<ReadonlyArray<string>, never>
  readonly members: ResourceState<ReadonlyArray<string>, never>
}

/**
 * The project's layout: its head, its tabs and a draft of the reader's own, and the
 * outlet its pages are drawn in. It is drawn once per project: moving between its
 * tabs leaves it as it is, the draft included, and only its outlet changes.
 */
export function projectLayoutView(props: ViewProps<{ readonly id: ProjectId }, Project, {}>) {
  const { element, fragment, projectArt, link, backLink } = dom(props.document)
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
  const owner = link(`${base}/responsable`, "tab-responsable", "tab", "Responsable")
  tabs.append(details, edit, owner)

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
    owner.toggleAttribute("aria-current", page.routeId === "project-owner")
  })
  return fragment(backLink(), hero, tabs, draft, outlet)
}

/** "Detalles", under the project's layout. */
export function projectView(
  props: ViewProps<{ readonly id: ProjectId }, Project, ProjectResources, { readonly open?: ReadonlyArray<ProjectSection> | undefined }>,
  /** The page's address with these sections open. */
  hrefWith: (open: ReadonlyArray<ProjectSection>) => string,
) {
  const { element, fragment, section, showList } = dom(props.document)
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
  // route's `favorite` action; the URL and the history stay where they are. Two
  // buttons send the same intent, and each says how its own submission goes: the
  // router knows which one sent it (the navigate event's sourceElement), marks it
  // (aria-busy, data-router-action) and offers to send it again.
  const form = element("form", "search favorite-form")
  form.method = "post"
  form.action = props.url.pathname
  // The intent of a submission with no button (form.requestSubmit()).
  const intent = element("input", "")
  intent.type = "hidden"
  intent.name = "intent"
  intent.value = "favorite"
  // The first button is the form's default: Enter in the note sends it.
  const heart = element("button", "favorite-heart", data.favorite ? "♥" : "♡")
  heart.name = "intent"
  heart.value = "favorite"
  heart.setAttribute("aria-label", "Favorito")
  const note = element("input", "")
  note.name = "note"
  note.placeholder = "Nota (Enter envía con ♥)"
  note.setAttribute("aria-label", "Nota")
  const toggle = element("button", "favorite-toggle", data.favorite ? "Quitar de favoritos" : "Marcar como favorito")
  toggle.name = "intent"
  toggle.value = "favorite"
  form.append(intent, heart, note, toggle)
  // Each button says how its own submission goes, and only its own: "Guardando…"
  // beside the one that sent it, its error, and a retry that sends it again. Nothing
  // is said by the page for the intent as a whole, so one never speaks for the other.
  // (Sent with no button, by form.requestSubmit(), the form itself is marked.)
  for (const [name, button] of [["heart", heart], ["toggle", toggle]] as const) {
    const status = element("span", "action-status source-status", "")
    status.setAttribute("role", "status")
    status.dataset.for = name
    const retry = element("button", "source-retry", "Reintentar")
    retry.type = "button"
    retry.hidden = true
    retry.dataset.for = name
    button.after(status, retry)
    props.submitState(button, (state) => {
      status.textContent = state.status === "pending" ? "Guardando…" : state.message ?? ""
      status.toggleAttribute("data-error", state.status === "error")
      retry.hidden = state.retry === null
      retry.onclick = state.retry
    })
  }
  const summaryHeading = element("h2", "detail-heading", "Resumen")
  summaryHeading.tabIndex = -1
  summaryHeading.dataset.routerFocus = ""
  body.append(summaryHeading, element("p", "detail-summary", data.summary), meta, form)

  // Resources: drawn as they arrive. Which sections are open is the page's query
  // (?open=notes,members): a toggle replaces the entry's address, which updates this
  // screen in place, so a link, F5, Back and Forward and the server all find them open.
  const sections: Record<ProjectSection, { details: HTMLDetailsElement; content: HTMLElement }> = {
    notes: section("Notas del proyecto"),
    members: section("Equipo"),
  }
  const names = Object.keys(sections) as Array<ProjectSection>
  let open = new Set(props.search.open ?? [])
  const showOpen = () => {
    // As an attribute too, so the server's HTML draws them open.
    for (const name of names) sections[name].details.toggleAttribute("open", open.has(name))
  }
  for (const name of names) {
    const { details } = sections[name]
    details.dataset.section = name
    details.addEventListener("toggle", () => {
      const now = names.filter((key) => sections[key].details.open)
      if (now.length === open.size && now.every((key) => open.has(key))) return
      open = new Set(now)
      props.navigate(hrefWith(now), { history: "replace" })
    })
  }
  showOpen()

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
    heart.textContent = next.data.favorite ? "♥" : "♡"
    showResources(next.resources)
    // Its query changed (Back or Forward, or another link to it): the sections follow.
    open = new Set(next.search.open ?? [])
    showOpen()
  })

  return fragment(body, sections.notes.details, sections.members.details)
}

export function projectErrorView(props: ErrorViewProps<ProjectFailure>) {
  const { errorScreen } = dom(props.document)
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

// Who answers for a project ------------------------------------------------------------

/** "Responsable", under the project's layout: drawn from its load's output alone. */
export function projectOwnerView(props: ViewProps<{ readonly id: ProjectId }, { readonly title: string; readonly name: string; readonly role: string }, {}>) {
  const { element, fragment } = dom(props.document)
  const body = element("div", "detail-body owner-body")
  const heading = element("h2", "detail-heading", "Responsable")
  heading.tabIndex = -1
  heading.dataset.routerFocus = ""
  const name = element("p", "owner-name", props.data.name)
  const role = element("p", "detail-summary owner-role", `${props.data.role} de ${props.data.title}`)
  body.append(heading, name, role)
  props.onUpdate((next) => {
    name.textContent = next.data.name
    role.textContent = `${next.data.role} de ${next.data.title}`
  })
  return fragment(body)
}

// The inbox, of whoever is signed in ------------------------------------------------

export function inboxView(props: ViewProps<{}, ReadonlyArray<string>, {}>) {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(
    heading("Bandeja de entrada"),
    element("p", "view-description", "La de quien tiene la sesión. Cambia de usuario en el panel: la de antes no se ve ni un instante."),
  )
  const list = element("ul", "inbox-list")
  const show = (items: ReadonlyArray<string>) => list.replaceChildren(...items.map((item) => element("li", "inbox-item", item)))
  show(props.data)
  props.onUpdate((next) => show(next.data))
  return fragment(backLink(), intro, list)
}

export function inboxLoadingView(props: ViewTools) {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(heading("Bandeja de entrada"), element("p", "view-description", "Cargando la bandeja…"))
  const skeleton = element("div", "activity-skeleton inbox-skeleton")
  skeleton.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "mid"]) skeleton.append(element("div", `skeleton ${width}`))
  return fragment(backLink(), intro, skeleton)
}

// Activity, committed immediately ------------------------------------------------

export function activityLoadingView(props: ViewTools) {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(heading("Actividad"), element("p", "view-description", "Cargando la actividad…"))
  const skeleton = element("div", "activity-skeleton")
  skeleton.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "mid", "wide"]) skeleton.append(element("div", `skeleton ${width}`))
  return fragment(backLink(), intro, skeleton)
}

/** The first screen of a project reached by its address with nothing kept: its
 * shape, before its data. */
export function projectLoadingView(props: ViewTools) {
  const { element, fragment, backLink } = dom(props.document)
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

