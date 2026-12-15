import { Page } from "@adeptus/core/web"
import { backLink, heading, skeleton } from "../ui/template"
import { inbox } from "./routes"

export const inboxView = Page.template(inbox, ({ data }, { el }) =>
  el(
    "section",
    {},
    backLink(el),
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Inbox"),
      el(
        "p",
        { class: "view-description" },
        "Switch users in the panel. The previous inbox disappears as soon as you switch.",
      ),
    ),
    el("ul", { class: "inbox-list" }, ...data.map((item) => el("li", { class: "inbox-item" }, item))),
  ),
)

export const inboxLoadingView = Page.screen((_, { el }) =>
  el(
    "section",
    {},
    backLink(el),
    el(
      "header",
      { class: "view-heading" },
      heading(el, "Inbox"),
      el("p", { class: "view-description" }, "Loading inbox…"),
    ),
    skeleton(el, "activity-skeleton inbox-skeleton", ["wide", "mid"]),
  ),
)
