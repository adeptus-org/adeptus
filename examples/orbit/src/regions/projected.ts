import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { branches, route } from "./fixture"

export const Projected = Page.component(
  { name: "ProjectedSensor", state: () => ({ count: 0, increment: Button.local({ id: "projected-increment" }) }) },
  ({ slot }: { slot: Page.TemplateNode }, _, ui) => {
    const { count, increment } = ui.state.value
    return ui.el(
      "article",
      { class: "orbit-projected" },
      increment.render({}, () =>
        Button.Root(
          ui,
          increment,
          {
            attrs: {
              class: "orb-btn",
              on: { click: () => ui.state.update((state) => ({ ...state, count: state.count + 1 })) },
            },
          },
          "Increment ",
          ui.el("span", { "data-count": "" }, count),
        ),
      ),
      slot,
    )
  },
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
