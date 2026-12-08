import { Option } from "effect"
import { unsafeCoerce } from "../core/coerce"
import type { RouteNotFound } from "../core/errors"
import { screen, type TemplateUI } from "../renderer/template/Template"
import type { ErrorViewProps, View, ViewTools } from "./View"

/**
 * The screens an app gets unless it gives its own: an address no route matches, a
 * failure with no view of its route's, and a load with no loading view. Plain, with
 * the heading marked as where the focus goes, so they read well before any style.
 */

const heading = (ui: TemplateUI, title: string) =>
  ui.el("h1", { tabindex: -1, "data-router-focus": "" }, title)

export const notFound = screen<ViewTools & { readonly error: RouteNotFound }>((_, ui) =>
  ui.el("section", { class: "router-screen" },
    heading(ui, "Página no encontrada"),
    ui.el("p", {}, "Ninguna ruta coincide con esta dirección."),
  ))

export const errorView = screen<ErrorViewProps<unknown>>(({ error, retry }, ui) =>
  ui.el("section", { class: "router-screen", role: "alert" },
    heading(ui, "No se pudo abrir esta página"),
    error.message ? ui.el("p", {}, error.message) : null,
    retry ? ui.el("button", { type: "button", on: { click: retry } }, "Reintentar") : null,
  ))

export const loadingView = screen((_, ui) =>
  ui.el("section", { class: "router-screen", role: "status", "aria-busy": "true" }, heading(ui, "Cargando…")))

/** The outlet's error view: the app's, read as any route's (typed by the errors of the
 * tree's routes, the only ones the outlet draws it for), or this one. The one place
 * the app's error view loses its type. */
export const errorViewOf = <E>(given: View<ErrorViewProps<E>> | undefined): View<ErrorViewProps<unknown>> =>
  Option.match(Option.fromUndefinedOr(given), {
    onNone: () => errorView,
    onSome: (view) => unsafeCoerce<View<ErrorViewProps<unknown>>>(view),
  })
