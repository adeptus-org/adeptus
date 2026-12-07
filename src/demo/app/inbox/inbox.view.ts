import type { Page } from "../../../router/web"
import { dom } from "../ui/dom"
import type { inbox } from "./routes"

// The inbox, of whoever is signed in.

export const inboxView: Page.View<typeof inbox> = (props) => {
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

export const inboxLoadingView: Page.View<typeof inbox, "loading"> = (props) => {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(heading("Bandeja de entrada"), element("p", "view-description", "Cargando la bandeja…"))
  const skeleton = element("div", "activity-skeleton inbox-skeleton")
  skeleton.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "mid"]) skeleton.append(element("div", `skeleton ${width}`))
  return fragment(backLink(), intro, skeleton)
}
