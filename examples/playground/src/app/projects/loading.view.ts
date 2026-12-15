import { Page } from "@adeptus/core/web"
import { backLink, skeleton } from "../ui/template"

export const projectLoadingView = Page.screen((_, { el }) =>
  el(
    "section",
    {},
    backLink(el),
    el(
      "div",
      { class: "detail-hero", "aria-hidden": "true" },
      el("span", { class: "project-art skeleton-art" }),
      skeleton(el, "view-heading", ["wide", "mid"]),
    ),
    skeleton(el, "detail-body", ["wide", "wide", "mid"]),
    el("p", { class: "view-loading", role: "status" }, "Loading project…"),
  ),
)
