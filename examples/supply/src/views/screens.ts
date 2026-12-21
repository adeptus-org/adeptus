import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { ErrorViewProps, ViewTools } from "@adeptus/core/web"
import type { SupplyError } from "../api/client"

export const loadingScreen = Page.screen<ViewTools>((_, { el }) =>
  el("div", { class: "route-notice", role: "status" }, "Loading…"),
)

const RetryButton = Page.component(
  { state: () => ({ again: Button.local({ id: "route-retry" }) }) },
  (props: { readonly retry: () => void }, _services, ui) => {
    const { again } = ui.state.value
    return again.render({}, () =>
      Button.Root(ui, again, { attrs: { on: { click: () => props.retry() } } }, "Try again"),
    )
  },
)

export const errorScreen = Page.screen<ErrorViewProps<SupplyError>>()((page, ui) => {
  const { el } = ui
  return el(
    "section",
    { class: "route-notice", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Couldn’t open this page"),
    el("p", {}, page.error._tag === "LoadFailed" ? page.error.error.message : page.error.message),
    ui.option(page.retry, (retry) => RetryButton(ui, { retry })),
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
