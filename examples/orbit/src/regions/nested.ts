import { Page } from "@adeptus/core/web"
import { branches, route } from "./fixture"

export const nested = Page.template(route, ({ resources }, ui) =>
  ui.el(
    "section",
    {},
    ui.stream(resources.mission, {
      ...branches,
      ready: (name) => ui.el("article", {}, name, ui.stream(resources.reading, branches)),
    }),
  ),
)
