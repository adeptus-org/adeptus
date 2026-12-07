import type { Page } from "../../../router/web"
import { dom } from "../ui/dom"
import type { activity } from "./routes"

// Drawn at once, while the activity's data and its module load: not in the lazy
// module, which is what it waits for.

export const activityLoadingView: Page.View<typeof activity, "loading"> = (props) => {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(heading("Actividad"), element("p", "view-description", "Cargando la actividad…"))
  const skeleton = element("div", "activity-skeleton")
  skeleton.setAttribute("aria-hidden", "true")
  for (const width of ["wide", "mid", "wide"]) skeleton.append(element("div", `skeleton ${width}`))
  return fragment(backLink(), intro, skeleton)
}
