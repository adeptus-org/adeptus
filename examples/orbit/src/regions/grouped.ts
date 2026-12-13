import { Page } from "@adeptus/core/web"
import { branches, route } from "./fixture"

export const Group = (ui: Page.TemplateUI, first: Page.TemplateNode, second: Page.TemplateNode) =>
  ui.el(
    "article",
    { class: "orbit-group" },
    ui.el("span", { role: "status" }, "Waiting for both readings…"),
    first,
    second,
  )

export const grouped = Page.template(route, ({ resources }, ui) =>
  Group(ui, ui.stream(resources.mission, branches), ui.stream(resources.reading, branches)),
)
