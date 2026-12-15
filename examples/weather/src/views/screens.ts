import { Page } from "@adeptus/core/web"
import type { ErrorViewProps, ViewTools } from "@adeptus/core/web"
import type { WeatherError } from "../domain"
import { overview } from "../routes"

export const errorView = Page.screen<ErrorViewProps<WeatherError>>((page, { el, option }) =>
  el(
    "section",
    { class: "status-card", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Weather temporarily unavailable"),
    el("p", {}, page.error.message),
    el(
      "div",
      { class: "status-actions" },
      option(page.retry, (retry) =>
        el("button", { type: "button", class: "nav-btn", on: { click: () => retry() } }, "Try again"),
      ),
      el("a", { href: page.href(overview), class: "ghost-pill" }, "← Back to radar"),
    ),
  ),
)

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
