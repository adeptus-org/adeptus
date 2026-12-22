import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { branches, route } from "./fixture"

type Props = Pick<Page.TemplatePage<typeof route>, "resources">

const Sensor = Page.component(
  { name: "Sensor", state: () => ({ count: 0, increment: Button.local({ id: "owned-increment" }) }) },
  ({ resources }: Props, _, ui) => {
    const { count, increment } = ui.state.value
    return ui.el(
      "article",
      {},
      increment.render({}, () =>
        Button.Root(
          ui,
          increment,
          { attrs: { on: { click: () => ui.state.update((state) => ({ ...state, count: state.count + 1 })) } } },
          count,
        ),
      ),
      ui.stream(resources.reading, branches),
    )
  },
)

export const owned = Page.template(route, ({ resources }, ui) => ui.el("section", {}, Sensor(ui, { resources })))
