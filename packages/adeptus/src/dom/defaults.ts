/**
 * The router's own screens (not found, error, loading), and the app's in their place
 * when it gives its own (`ScreensOf`): what the outlet falls back on for what no route
 * draws.
 *
 * @since 0.1.0
 * @category Views
 */

import { Option } from "effect"
import type { RouteNotFound } from "../core/errors"
import { errorView, loadingView, notFound } from "./FallbackRenderer"
export { errorView, loadingView, notFound } from "./FallbackRenderer"
import type { AnyRoute, ErrorOf } from "../core/route/Route"
import { viewOf } from "../renderer/view/View"
import type { Draw, View } from "../renderer/view/View"
import type { ErrorViewProps, Fallbacks, ViewTools } from "./DomView"
import type { Given } from "../screen/view/View"

/** What the not-found view is given.
 *
 * @since 0.1.0
 * @category Views
 */
export type NotFoundProps = ViewTools & { readonly error: RouteNotFound }

/** The app's own screens, for what no route draws. Each left out is the router's.
 * `Needs` is what their components may use, which the app provides: any, for what the
 * app is handed (`WebRouter.define` reads what each says).
 *
 * @since 0.1.0
 * @category Views
 */
export interface ScreensOf<Routes extends AnyRoute, Needs = unknown, ClientNeeds = unknown> {
  /** An address no route has. */
  readonly notFound?: Given<NotFoundProps, Needs, ClientNeeds> | Draw<NotFoundProps>
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly error?: Given<ErrorViewProps<ErrorOf<Routes>>, Needs, ClientNeeds> | Draw<ErrorViewProps<ErrorOf<Routes>>>
  /** For a route with no `loading` view of its own. */
  readonly loading?: Given<ViewTools, Needs, ClientNeeds> | Draw<ViewTools>
}

/** The app's own screens, as an app types them by hand: their components and refs use no
 * service. Screens whose components or refs do are typed by what `Page.screen` returns.
 *
 * @since 0.1.0
 * @category Views
 */
export type Screens<Routes extends AnyRoute> = ScreensOf<Routes, never, never>

/** The app's view for an address no route has, or the router's (`notFound`).
 *
 * @since 0.1.0
 * @category Views
 */
export const notFoundOf = (given: View<NotFoundProps> | Draw<NotFoundProps> | undefined): View<NotFoundProps> =>
  Option.match(Option.fromUndefinedOr(given), { onNone: () => notFound, onSome: viewOf })

/** The app's loading view, or the router's (`loadingView`).
 *
 * @since 0.1.0
 * @category Views
 */
export const loadingViewOf = (given: View<ViewTools> | Draw<ViewTools> | undefined): View<ViewTools> =>
  Option.match(Option.fromUndefinedOr(given), { onNone: () => loadingView, onSome: viewOf })

/** The app's own screens, each its own or the router's: what the outlet falls back on.
 *
 * @since 0.1.0
 * @category Views
 */
export const fallbacksOf = <Routes extends AnyRoute>(screens: ScreensOf<Routes>): Fallbacks<ErrorOf<Routes>> => ({
  notFound: notFoundOf(screens.notFound),
  errorView: screens.error === undefined ? errorView : viewOf(screens.error),
  loadingView: loadingViewOf(screens.loading),
})
