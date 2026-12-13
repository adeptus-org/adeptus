import { Page } from "@adeptus/core/web"
import { branches, route } from "./fixture"

export const Projected = Page.component(
  { name: "ProjectedSensor", state: () => 0 },
  ({ slot }: { slot: Page.TemplateNode }, _, ui) =>
    ui.el(
      "article",
      { class: "orbit-projected" },
      ui.el(
        "button",
        {
          type: "button",
          class: "orb-btn",
          on: { click: () => ui.state.update((n) => n + 1) },
        },
        "Incrementar ",
        ui.el("span", { "data-count": "" }, ui.state.value),
      ),
      slot,
    ),
)

export const projected = Page.template(route, ({ resources }, ui) =>
  ui.el(
    "section",
    {},
    Projected(ui, {
      slot: ui.stream(resources.reading, branches),
    }),
  ),
)
