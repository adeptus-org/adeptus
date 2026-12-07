import type { ViewProps } from "../../../router/web"
import type { Project, ProjectId } from "../domain/project"
import { dom } from "../ui/dom.ui"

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
