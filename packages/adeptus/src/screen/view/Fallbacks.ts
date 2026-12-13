import type { RouteNotFound } from "../../core/errors"
import type { ErrorViewProps, View, ViewTools } from "../../renderer/view/View"

/** The app's own views, for what a route does not draw itself. */
export interface Fallbacks<E = unknown, T extends ViewTools = ViewTools> {
  /** For an address no route matches (only seen on a first load). */
  readonly notFound: View<T & { readonly error: RouteNotFound }>
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load (`ViewUnavailable`). */
  readonly errorView: View<ErrorViewProps<E, T>>
  /** The first screen while its data loads, and an `immediate` commit for a route
   * with no `loading` view of its own (or one whose module has not loaded yet). */
  readonly loadingView: View<T>
}
