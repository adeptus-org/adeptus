import { Context } from "effect"
import type { AnyRoute } from "../core/route/Route"
import type * as Renderer from "../renderer/view/View"
import type { SubmitStatus } from "../renderer/view/View"
import type { withLifetime } from "../renderer/view/View"
import type * as Rendering from "../renderer/view/ViewRenderer"
import type * as Screen from "../screen/view/View"
import type * as Registry from "../screen/view/ViewRegistry"
import type * as Fallback from "../screen/view/Fallbacks"
import type * as Defaults from "../screen/view/defaults"
import type * as Pages from "../screen/page/Page"

/**
 * The browser's host, the one the web and a server's first screen draw in: what a view
 * is (`renderer/view/View`) with the DOM's own types, and the tools a view drawn in a
 * document is given besides every host's. Each name here is the renderer's, made for
 * the DOM: what the web's entry points export under the same names.
 */

/** A view of its own code returns a DOM node; an element ref is an element. */
export interface DomHost extends Renderer.Host {
  readonly node: Node
  readonly element: Element
}

/** What every view drawn in a document is given besides its own data. */
export interface ViewTools extends Renderer.ViewTools<DomHost> {
  readonly [withLifetime]?: (signal: AbortSignal) => ViewTools
  /** The browser document used for imperative views and element refs. */
  readonly document: Document
  /** Calls `listener` now and whenever the action sent by this element (a button,
   * or a form submitted with no button) changes: `Pending`, or `Failed` with what to
   * tell and `retry`, which sends the form again with the same button. The element says
   * so by itself too, in `aria-busy` and `data-router-action`. */
  readonly submitState: (element: Element, listener: (state: SubmitStatus) => void) => void
}

export type ViewProps<Params, Data, Res, Search = {}> = Renderer.ViewProps<Params, Data, Res, Search, ViewTools>
export type ErrorViewProps<E> = Renderer.ErrorViewProps<E, ViewTools>
export type ReadyProps<R extends AnyRoute> = Renderer.ReadyProps<R, ViewTools>
export type FrameProps<R extends AnyRoute> = Renderer.FrameProps<R, ViewTools>
export type AnyReadyProps = Renderer.AnyReadyProps<ViewTools>
export type AnyFrameProps = Renderer.AnyFrameProps<ViewTools>

/** The renderer of an app on the web, as a service the outlet and a server's render ask
 * for: the router's templates (`effect-router/renderer/template`'s `layer`, which
 * `WebRouter.platform` gives by default) or another
 * (`Layer.succeed(ViewRenderer, renderer)`, at a mount or for a request). */
/** What draws views in a document and writes them on a server. */
export type ViewRendererShape = Rendering.ViewRendererShape<ViewTools>

export class ViewRenderer extends Context.Service<ViewRenderer, ViewRendererShape>()("effect-router/ViewRenderer") {}

// A screen's views, drawn in a document --------------------------------------

export type DrawnRoute = Screen.DrawnRoute<ViewTools>
export type AnyRouteView = Screen.AnyRouteView<ViewTools>
export type AnyRouteViews = Screen.AnyRouteViews<ViewTools>
export type RouteView<R extends AnyRoute> = Screen.RouteView<R, ViewTools>
export type RouteViews<R extends AnyRoute> = Screen.RouteViews<R, ViewTools>
export type ViewsTable<Rt extends AnyRoute> = Screen.ViewsTable<Rt, ViewTools>
export type Views<R extends AnyRoute> = Registry.Views<R, ViewTools>
export type Fallbacks<E = unknown> = Fallback.Fallbacks<E, ViewTools>
export type Screens<Routes extends AnyRoute> = Defaults.Screens<Routes, ViewTools>
export type NotFoundProps = Defaults.NotFoundProps<ViewTools>
export type Spec<R extends AnyRoute> = Pages.Spec<R, ViewTools>
export type PagesOf<Routes extends AnyRoute> = Pages.PagesOf<Routes, ViewTools>
