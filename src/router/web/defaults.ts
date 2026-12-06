import type { RouteNotFound } from "../core/errors"
import type { ErrorViewProps, View, ViewTools } from "./View"

/**
 * The screens an app gets unless it gives its own: an address no route matches, a
 * failure with no view of its route's, and a load with no loading view. Plain, with
 * the heading marked as where the focus goes, so they read well before any style.
 */

const screen = (document: Document, role: "alert" | "status" | null, title: string, detail: string | null) => {
  const section = document.createElement("section")
  section.className = "router-screen"
  if (role) section.setAttribute("role", role)
  const heading = document.createElement("h1")
  heading.tabIndex = -1
  heading.dataset.routerFocus = ""
  heading.textContent = title
  section.append(heading)
  if (detail) {
    const text = document.createElement("p")
    text.textContent = detail
    section.append(text)
  }
  return section
}

export const notFound: View<ViewTools & { readonly error: RouteNotFound }> = (props) =>
  screen(props.document, null, "Página no encontrada", "Ninguna ruta coincide con esta dirección.")

export const errorView: View<ErrorViewProps<unknown>> = (props) => {
  const section = screen(props.document, "alert", "No se pudo abrir esta página", props.error.message)
  if (props.retry) {
    const retry = props.document.createElement("button")
    retry.type = "button"
    retry.textContent = "Reintentar"
    retry.addEventListener("click", props.retry)
    section.append(retry)
  }
  return section
}

export const loadingView: View<ViewTools> = (props) => {
  const section = screen(props.document, "status", "Cargando…", null)
  section.setAttribute("aria-busy", "true")
  return section
}
