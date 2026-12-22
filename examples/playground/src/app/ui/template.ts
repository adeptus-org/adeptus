import type { Option } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { ProjectCard } from "../projects/domain"

type El = Page.TemplateUI["el"]

export const heading = (el: El, title: string) =>
  el("h1", { class: "view-title", tabindex: -1, "data-router-focus": "" }, title)

export const backLink = (el: El) =>
  el("a", { class: "back-link", href: "/", "data-router-link": "back" }, "← All projects")

export const projectArt = (el: El, artwork: ProjectCard["artwork"], attrs: Page.TemplateAttributes) =>
  el(
    "span",
    { class: `project-art art-${artwork}`, "aria-hidden": "true", ...attrs },
    el("i", {}),
    el("i", {}),
    el("i", {}),
  )

export const skeleton = (el: El, classes: string, widths: readonly string[]) =>
  el(
    "div",
    { class: classes, "aria-hidden": "true" },
    ...widths.map((width) => el("div", { class: `skeleton ${width}` })),
  )

/** Tries the failed load again. */
const RetryButton = Page.component(
  { state: () => ({ button: Button.local({ id: "route-retry" }) }) },
  ({ again }: { readonly again: () => void }, _, ui) => {
    const { button } = ui.state.value
    return button.render({}, () =>
      Button.Root(ui, button, { attrs: { class: "retry-button", on: { click: () => again() } } }, "Retry"),
    )
  },
)

export function errorScreen(ui: Page.TemplateUI, title: string, message: string, retry: Option.Option<() => void>) {
  const { el, option } = ui
  return el(
    "section",
    {},
    backLink(el),
    el(
      "div",
      { class: "route-error" },
      heading(el, title),
      el("p", { class: "view-description" }, message),
      option(retry, (again) => RetryButton(ui, { again })),
    ),
  )
}
