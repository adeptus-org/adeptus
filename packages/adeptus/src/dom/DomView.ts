import type { AnyRoute } from "../core/route/Route"
import type * as Screen from "../screen/view/View"
import type * as Registry from "../screen/view/ViewRegistry"
import type * as Fallback from "../screen/view/Fallbacks"
import type * as Pages from "../screen/page/Page"
import type { ViewTools } from "../renderer/view/DomHost"

/**
 * The browser's host for a screen's views. What a view is given in a document, and the
 * renderer that draws it there, are the renderer's (`renderer/view/DomHost`): said
 * here again under the names the web's entry points use.
 */
export { ViewRenderer } from "../renderer/view/DomHost"
export type {
  AnyFrameProps,
  AnyReadyProps,
  DomHost,
  ErrorViewProps,
  FrameProps,
  ReadyProps,
  ViewProps,
  ViewRendererShape,
  ViewTools,
} from "../renderer/view/DomHost"

// A screen's views, drawn in a document --------------------------------------

/** The slots of the route a screen is drawn by, once the outlet has found them: its
 * `ready` view, and its `loading`, `error` and `frame` views when it has them.
 *
 * @since 0.1.0
 * @category Views
 */
export type DrawnRoute = Screen.DrawnRoute<ViewTools>
/** A route's views by state, for any route: with the props any route's view is given.
 *
 * @since 0.1.0
 * @category Views
 */
export type AnyRouteView = Screen.AnyRouteView<ViewTools>
/** How any route is drawn (`view`), and how its screen comes in and goes out
 * (`enter`, `exit`).
 *
 * @since 0.1.0
 * @category Views
 */
export type AnyRouteViews = Screen.AnyRouteViews<ViewTools>
/** One route's screen, by its state: `ready`, and optionally `loading`, `error` and
 * the `frame` around them, each given at once or lazily (`Page.lazy`).
 *
 * @since 0.1.0
 * @category Views
 */
export type RouteView<R extends AnyRoute> = Screen.RouteView<R, ViewTools>
/** How one route is drawn (`view`), and the View Transition motions its screen
 * comes in and goes out with (`enter`, `exit`).
 *
 * @since 0.1.0
 * @category Views
 */
export type RouteViews<R extends AnyRoute> = Screen.RouteViews<R, ViewTools>
/** One entry per route of the tree, layouts included, by the route's id.
 *
 * @since 0.1.0
 * @category Views
 */
export type ViewsTable<Rt extends AnyRoute> = Screen.ViewsTable<Rt, ViewTools>
/** A route tree's views (`Views.make`): each route's slots by its id (`of`), and
 * `prepare`, which loads the lazy views of a screen before it is drawn. What the
 * outlet and the transitions read.
 *
 * @since 0.1.0
 * @category Views
 */
export type Views<R extends AnyRoute> = Registry.Views<R, ViewTools>
export type Fallbacks<E = unknown> = Fallback.Fallbacks<E, ViewTools>
export type Spec<R extends AnyRoute> = Pages.Spec<R, ViewTools>
export type PagesOf<Routes extends AnyRoute> = Pages.PagesOf<Routes, ViewTools>
