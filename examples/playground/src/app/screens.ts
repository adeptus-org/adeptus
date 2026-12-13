import { Option } from "effect"
import { Page } from "@adeptus/core/web"
import type { ViewTools } from "@adeptus/core/web"
import { errorScreen } from "./ui/template"

export const notFoundView = Page.screen((_, ui) =>
  errorScreen(ui, "Página no encontrada", "Ninguna ruta coincide con esta dirección.", Option.none()))

export const errorView = Page.screen<ViewTools & { readonly error: { readonly message: string }; readonly retry: Option.Option<() => void> }>(({ error, retry }, ui) =>
  errorScreen(ui, "No se pudo abrir esta página", error.message, retry))

export const loadingView = Page.screen((_, { el }) => el("p", { class: "view-loading", role: "status" }, "Cargando…"))
