import type { Page } from "../../../router/web"
import type { ProjectCard } from "../projects/domain"
import { project } from "../projects/routes"
import { dom } from "../ui/dom"
import type { catalog } from "./routes"

/** The list of projects, searched by the address's `?q=`. Each links to its project's
 * page where the app mounts it (`props.href`). */
export const catalogView: Page.View<typeof catalog> = (props) => {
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
    const anchor = link(props.href(project, { id: card.id }), `catalogo-${card.artwork}`, "project-link")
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
