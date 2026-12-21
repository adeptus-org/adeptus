import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { ErrorViewProps, ViewTools } from "@adeptus/core/web"
import type { WeatherError } from "../domain"
import { overview } from "../routes"

/** Loads the failed page again. */
const TryAgain = Page.component(
  { state: () => ({ again: Button.local({ id: "weather-try-again" }) }) },
  ({ retry }: { readonly retry: () => void }, _, ui) => {
    const { again } = ui.state.value
    return again.render({}, () =>
      Button.Root(ui, again, { attrs: { class: "nav-btn", on: { click: () => retry() } } }, "Try again"),
    )
  },
)

export const errorView = Page.screen<ErrorViewProps<WeatherError>>((page, ui) => {
  const { el, option } = ui
  return el(
    "section",
    { class: "status-card", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Weather temporarily unavailable"),
    el("p", {}, page.error.message),
    el(
      "div",
      { class: "status-actions" },
      option(page.retry, (retry) => TryAgain(ui, { retry })),
      el("a", { href: page.href(overview), class: "ghost-pill" }, "← Back to radar"),
    ),
  )
})

export const loadingView = Page.screen<ViewTools>((_, { el }) =>
  el(
    "section",
    { class: "status-card", role: "status" },
    el("div", { class: "spinner", "aria-hidden": "true" }),
    el("p", {}, "Checking weather stations…"),
  ),
)

export const notFoundView = Page.screen<ViewTools>((page, { el }) =>
  el(
    "section",
    { class: "status-card" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Station not found"),
    el("p", {}, "This address doesn’t match any of our cities."),
    el("a", { href: page.href(overview), class: "nav-btn" }, "← Go to global radar"),
  ),
)
