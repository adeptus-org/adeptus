import { Cause } from "effect"
import type { ErrorViewProps } from "../../../../router/web"
import type { ProjectFailure } from "../../domain/project"
import { dom } from "../../ui/dom.ui"

/** What the project's routes draw when their load fails: the layout's and each page's. */
export function projectErrorView(props: ErrorViewProps<ProjectFailure>) {
  const { errorScreen } = dom(props.document)
  const error = props.error
  let title = "Proyecto no disponible"
  let detail = error.message
  if (error._tag === "InvalidRouteParams") {
    title = "Identificador de proyecto inválido"
    detail = "La dirección necesita un UUID válido para identificar el proyecto."
  } else if (error._tag === "LoadDefect") {
    detail = `${error.message} ${Cause.pretty(error.cause)}`
  }
  // error._tag === "LoadFailed": error.error is a ProjectFailure, typed.
  return errorScreen(title, detail, props.retry)
}
