import type { Option } from "effect"
import type { Page } from "@adeptus/core/web"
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

export function errorScreen(
  { el, option }: Page.TemplateUI,
  title: string,
  message: string,
  retry: Option.Option<() => void>,
) {
  return el(
    "section",
    {},
    backLink(el),
    el(
      "div",
      { class: "route-error" },
      heading(el, title),
      el("p", { class: "view-description" }, message),
      option(retry, (again) =>
        el("button", { class: "retry-button", type: "button", on: { click: () => again() } }, "Retry"),
      ),
    ),
  )
}
