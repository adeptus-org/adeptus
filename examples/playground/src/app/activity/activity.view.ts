import { Page } from "@adeptus/core/web"
import { backLink, heading } from "../ui/template"
import { activity } from "./routes"

// This module is loaded lazily beside the activity data.
export const activityView = Page.template(activity, ({ data }, { el }) =>
  el(
    "section",
    {},
    backLink(el),
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Activity"),
      el(
        "p",
        { class: "view-description" },
        'This route uses commit: "immediate" and freshness: "http". The server sends an ETag and Cache-Control: max-age=3, stale-while-revalidate=20.',
      ),
    ),
    el("p", { class: "activity-generated" }, `Generated on the server at ${data.generatedAt}`),
    el(
      "ul",
      { class: "activity-list" },
      ...data.items.map((item) => el("li", {}, el("time", {}, item.when), el("span", {}, item.what))),
    ),
  ),
)
