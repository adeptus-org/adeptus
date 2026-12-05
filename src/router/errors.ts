import { Cause, Data } from "effect"

/** No route matches the address. Only seen on the first load: a link to an
 * unknown address is left to the browser, which loads it as a document. */
export class RouteNotFound extends Data.TaggedError("RouteNotFound")<{
  readonly href: string
}> {
  override get message() {
    return "Página no encontrada."
  }
}

/** A route matched, but its params schema refused the segments. */
export class InvalidRouteParams extends Data.TaggedError("InvalidRouteParams")<{
  readonly path: string
  readonly fields: ReadonlyArray<string>
}> {
  override get message() {
    const noun = this.fields.length === 1 ? "el parámetro" : "los parámetros"
    return `La URL no es válida. Revisa ${noun} ${this.fields.join(", ")}.`
  }
}

/** The loader failed with one of its declared, expected errors. */
export class LoadFailed<E> extends Data.TaggedError("LoadFailed")<{
  readonly routeId: string
  readonly error: E
}> {
  override get message() {
    const error: unknown = this.error
    if (typeof error === "object" && error !== null && "message" in error) return String(error.message)
    return String(error)
  }
}

/** The loader died: a bug, not an expected failure. The cause is kept whole. */
export class LoadDefect extends Data.TaggedError("LoadDefect")<{
  readonly routeId: string
  readonly cause: Cause.Cause<unknown>
}> {
  override get message() {
    return "Algo salió mal al cargar esta página."
  }
}

export type LoadError<E> = LoadFailed<E> | LoadDefect

/** A navigation started with `router.navigate` that never took the screen:
 * another navigation replaced it, or the browser stopped it. */
export class NavigationAborted extends Data.TaggedError("NavigationAborted")<{
  readonly href: string
}> {}

/** The browser has no Navigation API. Every engine has shipped it (Safari in 26.2). */
export class NavigationUnsupported extends Data.TaggedError("NavigationUnsupported")<{}> {
  override get message() {
    return "Este navegador no tiene la Navigation API."
  }
}

/** An action's own, expected failure: the server refused the change. */
export class ActionFailed<E> extends Data.TaggedError("ActionFailed")<{
  readonly intent: string
  readonly error: E
}> {
  override get message() {
    const error: unknown = this.error
    if (typeof error === "object" && error !== null && "message" in error) return String(error.message)
    return String(error)
  }
}

/** The form's fields did not fit the action's input schema. */
export class InvalidActionInput extends Data.TaggedError("InvalidActionInput")<{
  readonly intent: string
  readonly issue: string
}> {
  override get message() {
    return `El formulario no es válido: ${this.issue}`
  }
}

/** The action died: a bug, not an expected failure. */
export class ActionDefect extends Data.TaggedError("ActionDefect")<{
  readonly intent: string
  readonly cause: Cause.Cause<unknown>
}> {
  override get message() {
    return "Algo salió mal al guardar el cambio."
  }
}

export type ActionError<E> = ActionFailed<E> | InvalidActionInput | ActionDefect
