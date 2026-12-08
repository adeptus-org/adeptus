import { Page } from "../../router/web"
import type { ViewTools } from "../../router/web"
import { errorScreen } from "./ui/template"

export const notFoundView = Page.screen((_, { el }) =>
  errorScreen(el, "Página no encontrada", "Ninguna ruta coincide con esta dirección.", null))

export const errorView = Page.screen<ViewTools & { readonly error: { readonly message: string }; readonly retry: (() => void) | null }>(({ error, retry }, { el }) =>
  errorScreen(el, "No se pudo abrir esta página", error.message, retry))

export const loadingView = Page.screen((_, { el }) => el("p", { class: "view-loading", role: "status" }, "Cargando…"))
