import { Option } from "effect"
import { unsafeCoerce } from "../core/coerce"
import type { RouteNotFound } from "../core/errors"
import type { ErrorViewProps, View, ViewTools } from "./View"

/**
 * The screens an app gets unless it gives its own: an address no route matches, a
 * failure with no view of its route's, and a load with no loading view. Plain, with
 * the heading marked as where the focus goes, so they read well before any style.
 */

/** What a screen says besides its title, when it says it. */
interface Said {
  readonly role: Option.Option<"alert" | "status">
  readonly detail: Option.Option<string>
}

const paragraph = (document: Document, text: string): HTMLElement => {
  const made = document.createElement("p")
  made.textContent = text
  return made
}

const screen = (document: Document, title: string, said: Said) => {
  const section = document.createElement("section")
  section.className = "router-screen"
  for (const role of Option.toArray(said.role)) section.setAttribute("role", role)
  const heading = document.createElement("h1")
  heading.tabIndex = -1
  heading.dataset.routerFocus = ""
  heading.textContent = title
  section.append(heading, ...Option.toArray(Option.map(said.detail, (text) => paragraph(document, text))))
  return section
}

export const notFound: View<ViewTools & { readonly error: RouteNotFound }> = (props) =>
  screen(props.document, "Página no encontrada", {
    role: Option.none(),
    detail: Option.some("Ninguna ruta coincide con esta dirección."),
  })

const retryButton = (document: Document, retry: () => void): HTMLElement => {
  const button = document.createElement("button")
  button.type = "button"
  button.textContent = "Reintentar"
  button.addEventListener("click", retry)
  return button
}

export const errorView: View<ErrorViewProps<unknown>> = (props) => {
  const section = screen(props.document, "No se pudo abrir esta página", {
    role: Option.some("alert"),
    detail: Option.liftPredicate(props.error.message, (message) => message !== ""),
  })
  // Only a failure that can be tried again offers it.
  section.append(...Option.toArray(Option.map(Option.fromNullishOr(props.retry), (retry) => retryButton(props.document, retry))))
  return section
}

export const loadingView: View<ViewTools> = (props) => {
  const section = screen(props.document, "Cargando…", { role: Option.some("status"), detail: Option.none() })
  section.setAttribute("aria-busy", "true")
  return section
}

/** The outlet's error view: the app's, read as any route's (typed by the errors of the
 * tree's routes, the only ones the outlet draws it for), or this one. The one place
 * the app's error view loses its type. */
export const errorViewOf = <E>(given: View<ErrorViewProps<E>> | undefined): View<ErrorViewProps<unknown>> =>
  Option.match(Option.fromUndefinedOr(given), {
    onNone: () => errorView,
    onSome: (view) => unsafeCoerce<View<ErrorViewProps<unknown>>>(view),
  })
