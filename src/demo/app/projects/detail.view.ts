import { Array as Arr, Option } from "effect"
import { SubmitStatus } from "../../../router/web"
import type { Page } from "../../../router/web"
import { dom } from "../ui/dom"
import { project } from "./routes"
import type { ProjectSection } from "./routes"

/** Its notes and its team, each as it arrives: typed by the route's `resources`. */
type ProjectResources = Page.Props<typeof project, "ready">["resources"]

/** The page's address with these sections open, where the app mounts it: none open, no `?open=`. */
const hrefWith = (props: Page.Props<typeof project, "ready">, open: ReadonlyArray<ProjectSection>) =>
  props.href(project, { id: props.params.id }, { search: { open: Option.getOrUndefined(Option.liftPredicate(open, Arr.isReadonlyArrayNonEmpty)) } })

/** "Detalles", under the project's layout. */
export const projectView: Page.View<typeof project> = (props) => {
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
      status.textContent = SubmitStatus.match(state, {
        Idle: () => "",
        Pending: () => "Guardando…",
        Failed: ({ message }) => message,
      })
      status.toggleAttribute("data-error", SubmitStatus.guards.Failed(state))
      // Only a failed one can be sent again: the button is there for it alone.
      retry.hidden = !SubmitStatus.guards.Failed(state)
      retry.onclick = SubmitStatus.match(state, { Idle: () => null, Pending: () => null, Failed: ({ retry }) => retry })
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
      props.navigate(hrefWith(props, now), { history: "replace" })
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
