import { Page } from "@adeptus/core/web"
import { Textarea } from "@adeptus/ui/input"
import { backLink, projectArt } from "../ui/template"
import { project, projectEdit, projectLayout, projectOwner } from "./routes"

const tabs = [
  { route: project, key: "tab-details", title: "Details" },
  { route: projectEdit, key: "tab-edit", title: "Edit title" },
  { route: projectOwner, key: "tab-owner", title: "Owner" },
]

/** A draft the layout keeps while its pages change under it. */
const Draft = Page.component({ state: () => ({ field: Textarea.local({ id: "project-draft" }) }) }, (_: {}, __, ui) => {
  const { field } = ui.state.value
  return ui.el(
    "label",
    { class: "draft" },
    ui.el("span", { class: "draft-label" }, "Draft (kept in this layout only)"),
    field.render({}, () =>
      Textarea.Root(ui, field, {
        attrs: { name: "draft", rows: 2, placeholder: "Type here, then switch tabs. Your draft stays here." },
      }),
    ),
  )
})

export const projectLayoutView = Page.template(projectLayout, (page, ui) => {
  const { el } = ui
  return el(
    "section",
    {},
    backLink(el),
    el(
      "div",
      { class: "detail-hero" },
      projectArt(el, page.data.artwork, { style: "view-transition-name: project-art" }),
      el(
        "header",
        { class: "view-heading" },
        el("h1", { class: "view-title" }, page.data.title),
        el("p", { class: "view-description" }, page.data.discipline),
      ),
    ),
    el(
      "nav",
      { class: "tabs", "aria-label": "Project sections" },
      // The layout is drawn again each time another of its pages is drawn under it.
      ...tabs.map(({ route, key, title }) =>
        el(
          "a",
          {
            href: page.href(route, { id: page.params.id }),
            class: "tab",
            "data-router-link": key,
            "aria-current": page.under.routeId === route.id && "page",
          },
          title,
        ),
      ),
    ),
    Draft(ui, {}),
    el("section", { class: "layout-outlet", "data-router-outlet": "" }),
  )
})
