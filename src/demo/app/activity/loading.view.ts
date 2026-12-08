import { Page } from "../../../router/web"
import { backLink, heading, skeleton } from "../ui/template"

export const activityLoadingView = Page.screen((_, { el }) => el("section", {}, backLink(el),
  el("header", { class: "view-heading" }, heading(el, "Actividad"),
    el("p", { class: "view-description" }, "Cargando la actividad…")),
  skeleton(el, "activity-skeleton", ["wide", "mid", "wide"])))
