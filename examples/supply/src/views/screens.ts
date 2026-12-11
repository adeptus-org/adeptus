import { Page } from "effect-router/web"
import type { ErrorViewProps, ViewTools } from "effect-router/web"
import type { SupplyError } from "../api/client"

export const loadingScreen = Page.screen<ViewTools>((_, { el }) =>
  el("div", { class: "route-notice", role: "status" }, "Loading…"),
)

export const errorScreen = Page.screen<ErrorViewProps<SupplyError>>()((page, ui) => {
  const { el } = ui
  return el(
    "section",
    { class: "route-notice", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this page"),
    el("p", {}, page.error._tag === "LoadFailed" ? page.error.error.message : page.error.message),
    ui.option(page.retry, (retry) => el("button", { type: "button", on: { click: retry } }, "Try again")),
    el("a", { href: "/" }, "Back to the store"),
  )
})

export const notFoundScreen = Page.screen<ViewTools>((_, { el }) =>
  el(
    "section",
    { class: "route-notice" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Page not found"),
    el("a", { href: "/" }, "Back to the store"),
  ),
)
