import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { backLink, projectArt } from "../ui/template"
import { project, projectEdit, projectLayout, projectOwner } from "./routes"

const bindTab = Page.ref<HTMLAnchorElement, string>()((node, routeId, tools) =>
  Effect.sync(() => {
    tools.onPage((child) => {
      if (child.routeId === routeId) node.setAttribute("aria-current", "page")
      else node.removeAttribute("aria-current")
    })
  }),
)

const tabs = [
  { route: project, key: "tab-details", title: "Details", ref: bindTab(project.id) },
  { route: projectEdit, key: "tab-edit", title: "Edit title", ref: bindTab(projectEdit.id) },
  { route: projectOwner, key: "tab-owner", title: "Owner", ref: bindTab(projectOwner.id) },
]

export const projectLayoutView = Page.template(projectLayout, (page, { el }) => {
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
      ...tabs.map(({ route, key, title, ref }) => {
        const href = page.href(route, { id: page.params.id })
        return el(
          "a",
          { href, class: "tab", "data-router-link": key, "aria-current": page.url.pathname === href && "page", ref },
          title,
        )
      }),
    ),
    el(
      "label",
      { class: "draft" },
      el("span", { class: "draft-label" }, "Draft (kept in this layout only)"),
      el("textarea", { name: "draft", rows: 2, placeholder: "Type here, then switch tabs. Your draft stays here." }),
    ),
    el("section", { class: "layout-outlet", "data-router-outlet": "" }),
  )
})
