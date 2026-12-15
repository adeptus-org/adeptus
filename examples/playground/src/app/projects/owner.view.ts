import { Page } from "@adeptus/core/web"
import { projectOwner } from "./routes"

export const projectOwnerView = Page.template(projectOwner, ({ data }, { el }) =>
  el(
    "div",
    { class: "detail-body owner-body" },
    el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Owner"),
    el("p", { class: "owner-name" }, data.name),
    el("p", { class: "detail-summary owner-role" }, `${data.role} for ${data.title}`),
  ),
)
