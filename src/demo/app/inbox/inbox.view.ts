import { Page } from "../../../router/web"
import { backLink, heading, skeleton } from "../ui/template"
import { inbox } from "./routes"

export const inboxView = Page.template(inbox, ({ data }, { el }) => el("section", {}, backLink(el),
  el("header", { class: "view-heading" }, heading(el, "Bandeja de entrada"),
    el("p", { class: "view-description" }, "La de quien tiene la sesión. Cambia de usuario en el panel: la de antes no se ve ni un instante.")),
  el("ul", { class: "inbox-list" }, ...data.map(item => el("li", { class: "inbox-item" }, item)))))

export const inboxLoadingView = Page.screen((_, { el }) => el("section", {}, backLink(el),
  el("header", { class: "view-heading" }, heading(el, "Bandeja de entrada"),
    el("p", { class: "view-description" }, "Cargando la bandeja…")),
  skeleton(el, "activity-skeleton inbox-skeleton", ["wide", "mid"])))
