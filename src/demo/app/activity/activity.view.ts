import { Page } from "../../../router/web"
import { backLink, heading } from "../ui/template"
import { activity } from "./routes"

// This module is loaded lazily beside the activity data.
export const activityView = Page.template(activity, ({ data }, { el }) =>
  el("section", {}, backLink(el),
    el("header", { class: "view-heading" }, heading(el, "Actividad"),
      el("p", { class: "view-description" },
        'commit: "immediate" y freshness: "http". La respuesta dice Cache-Control: max-age=3, stale-while-revalidate=20, con ETag.')),
    el("p", { class: "activity-generated" }, `Generada por el servidor a las ${data.generatedAt}`),
    el("ul", { class: "activity-list" }, ...data.items.map(item =>
      el("li", {}, el("time", {}, item.when), el("span", {}, item.what))))),
)
