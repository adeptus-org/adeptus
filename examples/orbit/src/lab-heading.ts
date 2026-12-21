import { Boolean as Bool, Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { icon } from "./graphics"

const Reload = Page.component({ name: "LabReload", state: () => Button.local({ id: "lab-reload" }) }, (_, __, ui) => {
  const reload = ui.state.value
  return reload.render({}, () =>
    Button.Root(
      ui,
      reload,
      { attrs: { class: "orb-btn", on: { click: () => Effect.sync(() => window.location.reload()) } } },
      icon(ui, "refresh", 16),
      import.meta.env.MODE === "csr" ? "Reload with CSR" : "Reload with SSR",
    ),
  )
})

export const labHeading = (ui: Page.TemplateUI, title: "Streaming" | "Regions", other: string, next: string) =>
  ui.el(
    "div",
    { class: "orb-heading lab-heading" },
    ui.el(
      "div",
      { class: "lab-tabs" },
      ui.el("h1", { tabindex: -1, "data-router-focus": "" }, title),
      ui.el(
        "a",
        { href: other, "data-router-link": "other-lab" },
        Bool.match(title === "Streaming", {
          onTrue: () => "Test regions",
          onFalse: () => "Measure streaming",
        }),
        icon(ui, "arrow", 15),
      ),
    ),
    ui.el(
      "div",
      { class: "inline-actions" },
      Reload(ui, {}),
      ui.el(
        "a",
        { class: "orb-btn primary", href: next, "data-router-link": "next-run" },
        icon(ui, "play", 14),
        "New run",
      ),
    ),
  )
