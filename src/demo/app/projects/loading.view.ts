import type { ViewTools } from "../../../router/web"
import { dom } from "../ui/dom"

/** The first screen of a project reached by its address with nothing kept: its
 * shape, before its data. One for every page under the project's layout: it reads
 * only what every view is given. */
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
