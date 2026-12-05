import type { Cause } from "effect"
import { Schema } from "effect"

/**
 * The router's errors, as schemas: each is a `Schema.TaggedError`, so it can be
 * yielded, matched by `_tag`, encoded and decoded. The ones that carry what a loader
 * or an action failed with keep that value's own type through a type parameter.
 */

/** No route matches the address. Only seen on the first load: a link to an
 * unknown address is left to the browser, which loads it as a document. */
export class RouteNotFound extends Schema.TaggedError<RouteNotFound>()("RouteNotFound", {
  href: Schema.String,
}) {
  override get message() {
    return "Página no encontrada."
  }
}

/** A route matched, but its params schema refused the segments. */
export class InvalidRouteParams extends Schema.TaggedError<InvalidRouteParams>()("InvalidRouteParams", {
  path: Schema.String,
  fields: Schema.Array(Schema.String),
}) {
  override get message() {
    const noun = this.fields.length === 1 ? "el parámetro" : "los parámetros"
    return `La URL no es válida. Revisa ${noun} ${this.fields.join(", ")}.`
  }
}

const messageOf = (error: unknown) =>
  typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error)

/** The loader failed with one of its declared, expected errors. */
export class LoadFailed<E = unknown> extends Schema.TaggedError<LoadFailed<any>>()("LoadFailed", {
  routeId: Schema.String,
  error: Schema.Unknown,
}) {
  declare readonly error: E
  override get message() {
    return messageOf(this.error)
  }
}

/** The loader died: a bug, not an expected failure. The cause is kept whole. */
export class LoadDefect extends Schema.TaggedError<LoadDefect>()("LoadDefect", {
  routeId: Schema.String,
  cause: Schema.Unknown,
}) {
  declare readonly cause: Cause.Cause<unknown>
  override get message() {
    return "Algo salió mal al cargar esta página."
  }
}

export type LoadError<E> = LoadFailed<E> | LoadDefect

/** A navigation started with `router.navigate` that never took the screen:
 * another navigation replaced it, or the browser stopped it. */
export class NavigationAborted extends Schema.TaggedError<NavigationAborted>()("NavigationAborted", {
  href: Schema.String,
}) {}

/** The browser has no Navigation API. Every engine has shipped it (Safari in 26.2). */
export class NavigationUnsupported extends Schema.TaggedError<NavigationUnsupported>()("NavigationUnsupported", {}) {
  override get message() {
    return "Este navegador no tiene la Navigation API."
  }
}

/** An action's own, expected failure: the server refused the change. */
export class ActionFailed<E = unknown> extends Schema.TaggedError<ActionFailed<any>>()("ActionFailed", {
  intent: Schema.String,
  error: Schema.Unknown,
}) {
  declare readonly error: E
  override get message() {
    return messageOf(this.error)
  }
}

/** The form's fields did not fit the action's input schema. */
export class InvalidActionInput extends Schema.TaggedError<InvalidActionInput>()("InvalidActionInput", {
  intent: Schema.String,
  issue: Schema.String,
}) {
  override get message() {
    return `El formulario no es válido: ${this.issue}`
  }
}

/** The action died: a bug, not an expected failure. */
export class ActionDefect extends Schema.TaggedError<ActionDefect>()("ActionDefect", {
  intent: Schema.String,
  cause: Schema.Unknown,
}) {
  declare readonly cause: Cause.Cause<unknown>
  override get message() {
    return "Algo salió mal al guardar el cambio."
  }
}

export type ActionError<E> = ActionFailed<E> | InvalidActionInput | ActionDefect
