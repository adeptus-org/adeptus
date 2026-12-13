import { Page } from "@adeptus/core/web"
import { branches, route } from "./fixture"

type Props = Pick<Page.TemplatePage<typeof route>, "resources">

const Sensor = Page.component({ name: "Sensor", state: () => 0 }, ({ resources }: Props, _, ui) =>
  ui.el(
    "article",
    {},
    ui.el("button", { on: { click: () => ui.state.update((n) => n + 1) } }, ui.state.value),
    ui.stream(resources.reading, branches),
  ),
)

export const owned = Page.template(route, ({ resources }, ui) => ui.el("section", {}, Sensor(ui, { resources })))
