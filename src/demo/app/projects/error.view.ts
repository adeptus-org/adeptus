import { Cause, Match } from "effect"
import { Page } from "../../../router/web"
import type { ErrorViewProps } from "../../../router/web"
import type { ProjectFailure } from "./domain"
import { errorScreen } from "../ui/template"

export const projectErrorView = Page.screen<ErrorViewProps<ProjectFailure>>(({ error, retry }, ui) =>
  Match.value(error).pipe(
    Match.tag("InvalidRouteParams", () =>
      errorScreen(ui, "Identificador de proyecto inválido", "La dirección necesita un UUID válido para identificar el proyecto.", retry)),
    Match.tag("LoadDefect", (defect) => errorScreen(ui, "Proyecto no disponible", `${defect.message} ${Cause.pretty(defect.cause)}`, retry)),
    Match.orElse((other) => errorScreen(ui, "Proyecto no disponible", other.message, retry)),
  ))
