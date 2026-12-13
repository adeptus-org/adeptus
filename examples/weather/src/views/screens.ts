import { Page } from "@adeptus/core/web"
import type { ErrorViewProps, ViewTools } from "@adeptus/core/web"
import type { WeatherError } from "../domain"
import { overview } from "../routes"

export const errorView = Page.screen<ErrorViewProps<WeatherError>>((page, { el, option }) =>
  el(
    "section",
    { class: "status-card", role: "alert" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Clima temporalmente no disponible"),
    el("p", {}, page.error.message),
    el(
      "div",
      { class: "status-actions" },
      option(page.retry, (retry) =>
        el("button", { type: "button", class: "nav-btn", on: { click: () => retry() } }, "Reintentar")),
      el("a", { href: page.href(overview), class: "ghost-pill" }, "← Volver al radar"),
    ),
  ))

export const loadingView = Page.screen<ViewTools>((_, { el }) =>
  el(
    "section",
    { class: "status-card", role: "status" },
    el("div", { class: "spinner", "aria-hidden": "true" }),
    el("p", {}, "Consultando estaciones meteorológicas…"),
  ))

export const notFoundView = Page.screen<ViewTools>((page, { el }) =>
  el(
    "section",
    { class: "status-card" },
    el("h1", { tabindex: -1, "data-router-focus": "" }, "Estación no encontrada"),
    el("p", {}, "Esta ruta no corresponde a ninguna ciudad registrada."),
    el("a", { href: page.href(overview), class: "nav-btn" }, "← Ir al radar global"),
  ))
