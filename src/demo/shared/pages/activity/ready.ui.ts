import type { Page } from "../../../../router/web"
import type { Activity } from "../../domain/activity"
import type { activity } from "../../routes/activity"
import { dom } from "../../ui/dom.ui"

// A module of its own, loaded when the activity page is first drawn (Page.lazy).
// The page commits at once: its skeleton is drawn meanwhile.

export const activityView: Page.View<typeof activity, "ready"> = (props) => {
  const { element, heading, fragment, backLink } = dom(props.document)
  const intro = element("header", "view-heading")
  intro.append(
    heading("Actividad"),
    element(
      "p",
      "view-description",
      "commit: \"immediate\" y freshness: \"http\". La respuesta dice Cache-Control: max-age=3, stale-while-revalidate=20, con ETag.",
    ),
  )
  const generated = element("p", "activity-generated", "")
  const list = element("ul", "activity-list")
  const show = (data: Activity) => {
    generated.textContent = `Generada por el servidor a las ${data.generatedAt}`
    list.replaceChildren(...data.items.map((item) => {
      const row = element("li", "")
      row.append(element("time", "", item.when), element("span", "", item.what))
      return row
    }))
  }
  show(props.data)
  props.onUpdate((next) => show(next.data))
  return fragment(backLink(), intro, generated, list)
}
