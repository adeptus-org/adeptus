import { Option } from "effect"
import type { RouteNotFound } from "../../core/errors"
import { screen, type TemplateUI } from "../../renderer/template/Template"
import type { AnyRoute, ErrorOf } from "../../core/route/Route"
import type { Fallbacks } from "./Fallbacks"
import { viewOf } from "../../renderer/view/View"
import type { Draw, ErrorViewProps, View, ViewTools } from "../../renderer/view/View"

/** What the not-found view is given. */
export type NotFoundProps<T extends ViewTools = ViewTools> = T & { readonly error: RouteNotFound }

/** The app's own screens, for what no route draws. Each left out is the router's. */
export interface Screens<Routes extends AnyRoute, T extends ViewTools = ViewTools> {
  /** An address no route has. */
  readonly notFound?: View<NotFoundProps<T>> | Draw<NotFoundProps<T>>
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly error?: View<ErrorViewProps<ErrorOf<Routes>, T>> | Draw<ErrorViewProps<ErrorOf<Routes>, T>>
  /** For a route with no `loading` view of its own. */
  readonly loading?: View<T> | Draw<T>
}

/**
 * The screens an app gets unless it gives its own: an address no route matches, a
 * failure with no view of its route's, and a load with no loading view. Plain, with
 * the heading marked as where the focus goes, so they read well before any style.
 */

const heading = (ui: TemplateUI, title: string) =>
  ui.el("h1", { tabindex: -1, "data-router-focus": "" }, title)

export const notFound = screen<NotFoundProps>((_, ui) =>
  ui.el("section", { class: "router-screen" },
    heading(ui, "Page not found"),
    ui.el("p", {}, "No route matches this address."),
  ))

export const errorView = screen<ErrorViewProps<unknown>>(({ error, retry }, ui) =>
  ui.el("section", { class: "router-screen", role: "alert" },
    heading(ui, "This page could not be opened"),
    ui.option(Option.liftPredicate(error.message, (message) => message !== ""), (message) => ui.el("p", {}, message)),
    ui.option(retry, (again) => ui.el("button", { type: "button", on: { click: () => again() } }, "Try again")),
  ))

export const loadingView = screen((_, ui) =>
  ui.el("section", { class: "router-screen", role: "status", "aria-busy": "true" }, heading(ui, "Loading…")))

/** The app's view for an address no route has, or this one. */
export const notFoundOf = <T extends ViewTools>(given: View<NotFoundProps<T>> | Draw<NotFoundProps<T>> | undefined): View<NotFoundProps<T>> =>
  Option.match(Option.fromUndefinedOr(given), { onNone: () => notFound, onSome: viewOf })

/** The app's loading view, or this one. */
export const loadingViewOf = <T extends ViewTools>(given: View<T> | Draw<T> | undefined): View<T> =>
  Option.match(Option.fromUndefinedOr(given), { onNone: () => loadingView, onSome: viewOf })

/** The app's own screens, each its own or the router's: what the outlet falls back on. */
export const fallbacksOf = <Routes extends AnyRoute, T extends ViewTools = ViewTools>(screens: Screens<Routes, T>): Fallbacks<ErrorOf<Routes>, T> => ({
  notFound: notFoundOf(screens.notFound),
  errorView: screens.error === undefined ? errorView : viewOf(screens.error),
  loadingView: loadingViewOf(screens.loading),
})
