import { Page } from "@adeptus/core/web"
import { backLink, heading, skeleton } from "../ui/template"

export const activityLoadingView = Page.screen((_, { el }) =>
  el(
    "section",
    {},
    backLink(el),
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Activity"),
      el("p", { class: "view-description" }, "Loading activity…"),
    ),
    skeleton(el, "activity-skeleton", ["wide", "mid", "wide"]),
  ),
)
