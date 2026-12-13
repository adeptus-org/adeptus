import { Page } from "@adeptus/core/web"
import { branches, route } from "./fixture"

export const siblings = Page.template(route, ({ resources }, ui) =>
  ui.el("section", {}, ui.stream(resources.mission, branches), ui.stream(resources.reading, branches)),
)
