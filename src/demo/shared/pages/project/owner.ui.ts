import type { ViewProps } from "../../../../router/web"
import type { ProjectId } from "../../domain/project"
import { dom } from "../../ui/dom.ui"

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
