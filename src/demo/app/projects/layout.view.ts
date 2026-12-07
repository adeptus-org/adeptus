import type { Page } from "../../../router/web"
import { dom } from "../ui/dom"
import { project, projectEdit, projectOwner } from "./routes"
import type { projectLayout } from "./routes"

/**
 * The project's layout: its head, its tabs and a draft of the reader's own, and the
 * outlet its pages are drawn in. It is drawn once per project: moving between its
 * tabs leaves it as it is, the draft included, and only its outlet changes.
 */
export const projectLayoutView: Page.View<typeof projectLayout> = (props) => {
  const { element, fragment, projectArt, link, backLink } = dom(props.document)
  const hero = element("div", "detail-hero")
  const intro = element("header", "view-heading")
  const title = element("h1", "view-title", props.data.title)
  intro.append(title, element("p", "view-description", props.data.discipline))
  // Where the catalog's artwork lands.
  const art = projectArt(props.data.artwork)
  art.style.viewTransitionName = "project-art"
  hero.append(art, intro)

  // Each tab is a page under the layout, linked where the app mounts it.
  const { id } = props.params
  const tabs = element("nav", "tabs")
  tabs.setAttribute("aria-label", "Secciones del proyecto")
  const details = link(props.href(project, { id }), "tab-detalles", "tab", "Detalles")
  const edit = link(props.href(projectEdit, { id }), "tab-editar", "tab", "Editar título")
  const owner = link(props.href(projectOwner, { id }), "tab-responsable", "tab", "Responsable")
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
    details.toggleAttribute("aria-current", page.routeId === project.id)
    edit.toggleAttribute("aria-current", page.routeId === projectEdit.id)
    owner.toggleAttribute("aria-current", page.routeId === projectOwner.id)
  })
  return fragment(backLink(), hero, tabs, draft, outlet)
}
