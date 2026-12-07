import { SubmitStatus } from "../../../../router/web"
import type { Page } from "../../../../router/web"
import type { projectEdit } from "../../routes/project"
import { dom } from "../../ui/dom.ui"

// A module of its own, loaded when the edit page is about to be drawn (Page.lazy):
// the navigation waits for it beside the project's data.

/** The child page: it changes the project's title in the store, under the key
 * the project page shares. Back then shows the new title there at once. Sending the
 * change to the API is the part that comes later. */
export const projectEditView: Page.View<typeof projectEdit, "ready"> = (props) => {
  const { element, fragment } = dom(props.document)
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
  // What the save button sent (also by Enter in the title, its form's default).
  props.submitState(save, (state) => {
    save.disabled = SubmitStatus.guards.Pending(state)
    note.toggleAttribute("data-error", SubmitStatus.guards.Failed(state))
    note.textContent = SubmitStatus.match(state, {
      Idle: () => "",
      Pending: ({ input }) => `Guardando «${input.title ?? ""}»… El encabezado ya lo muestra.`,
      Failed: ({ message }) => message,
    })
  })
  return fragment(intro, form, note)
}
