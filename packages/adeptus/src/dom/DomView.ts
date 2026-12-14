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
  AnyFrameProps, AnyReadyProps, DomHost, ErrorViewProps, FrameProps, ReadyProps, ViewProps, ViewRendererShape, ViewTools,
} from "../renderer/view/DomHost"

// A screen's views, drawn in a document --------------------------------------

export type DrawnRoute = Screen.DrawnRoute<ViewTools>
export type AnyRouteView = Screen.AnyRouteView<ViewTools>
export type AnyRouteViews = Screen.AnyRouteViews<ViewTools>
export type RouteView<R extends AnyRoute> = Screen.RouteView<R, ViewTools>
export type RouteViews<R extends AnyRoute> = Screen.RouteViews<R, ViewTools>
export type ViewsTable<Rt extends AnyRoute> = Screen.ViewsTable<Rt, ViewTools>
export type Views<R extends AnyRoute> = Registry.Views<R, ViewTools>
export type Fallbacks<E = unknown> = Fallback.Fallbacks<E, ViewTools>
export type Spec<R extends AnyRoute> = Pages.Spec<R, ViewTools>
export type PagesOf<Routes extends AnyRoute> = Pages.PagesOf<Routes, ViewTools>
