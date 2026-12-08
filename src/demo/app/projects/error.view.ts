import { Cause } from "effect"
import { Page } from "../../../router/web"
import type { ErrorViewProps } from "../../../router/web"
import type { ProjectFailure } from "./domain"
import { errorScreen } from "../ui/template"

export const projectErrorView = Page.screen<ErrorViewProps<ProjectFailure>>(({ error, retry }, { el }) => {
  if (error._tag === "InvalidRouteParams") {
    return errorScreen(el, "Identificador de proyecto inválido", "La dirección necesita un UUID válido para identificar el proyecto.", retry)
  }
  const detail = error._tag === "LoadDefect" ? `${error.message} ${Cause.pretty(error.cause)}` : error.message
  return errorScreen(el, "Proyecto no disponible", detail, retry)
})
