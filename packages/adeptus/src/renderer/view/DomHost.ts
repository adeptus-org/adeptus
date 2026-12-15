import { Context } from "effect"
import type { AnyRoute } from "../../core/route/Route"
import type * as Renderer from "./View"
import type { SubmitStatus } from "./View"
import type { withLifetime } from "./View"
import type * as Rendering from "./ViewRenderer"

/**
 * The browser's host, the one the web and a server's first screen draw in: what a view
 * is (`renderer/view/View`) with the DOM's own types, and the tools a view drawn in a
 * document is given besides every host's. Each name here is the renderer's, made for
 * the DOM: what the web's entry points export under the same names.
 */

/** A view of its own code returns a DOM node; an element ref is an element.
 *
 * @since 0.1.0
 * @category Ports
 */
export interface DomHost extends Renderer.Host {
  readonly node: Node
  readonly element: Element
}

/** What every view drawn in a document is given besides its own data.
 *
 * @since 0.1.0
 * @category Views
 */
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

/** What a `ready` view drawn in a document is given: its tools, with its route's
 * `params`, `search`, `data` and `resources`.
 *
 * @since 0.1.0
 * @category Views
 */
export type ViewProps<Params, Data, Res, Search = {}> = Renderer.ViewProps<Params, Data, Res, Search, ViewTools>
/** What an `error` view drawn in a document is given: its tools, with why its route
 * failed (`error`) and `retry`.
 *
 * @since 0.1.0
 * @category Views
 */
export type ErrorViewProps<E> = Renderer.ErrorViewProps<E, ViewTools>
/** What a route's `ready` view drawn in a document is given, typed by the route.
 *
 * @since 0.1.0
 * @category Views
 */
export type ReadyProps<R extends AnyRoute> = Renderer.ReadyProps<R, ViewTools>
/** What a route's `loading` and `frame` views drawn in a document are given: its tools,
 * with the route's params and query, before any data.
 *
 * @since 0.1.0
 * @category Views
 */
export type FrameProps<R extends AnyRoute> = Renderer.FrameProps<R, ViewTools>
/** What any route's `ready` view drawn in a document is given, as the outlet hands it:
 * its data and resources as `unknown`.
 *
 * @since 0.1.0
 * @category Views
 */
export type AnyReadyProps = Renderer.AnyReadyProps<ViewTools>
/** What any route's `loading` and `frame` views drawn in a document are given.
 *
 * @since 0.1.0
 * @category Views
 */
export type AnyFrameProps = Renderer.AnyFrameProps<ViewTools>

/** The renderer of an app on the web, as a service the outlet and a server's render ask
 * for: the router's templates (`@adeptus/core/renderer/template`'s `layer`, which
 * `WebRouter.platform` gives by default) or another
 * (`Layer.succeed(ViewRenderer, renderer)`, at a mount or for a request). */
/** What draws views in a document and writes them on a server.
 *
 * @since 0.1.0
 * @category Ports
 */
export type ViewRendererShape = Rendering.ViewRendererShape<ViewTools>

/** The renderer of an app on the web, as a service the outlet and a server's render ask
 * for: the router's templates (`@adeptus/core/renderer/template`'s `layer`, which
 * `WebRouter.platform` gives by default) or another
 * (`Layer.succeed(ViewRenderer, renderer)`, at a mount or for a request).
 *
 * @since 0.1.0
 * @category Ports
 */
export class ViewRenderer
  extends /*#__PURE__*/ Context.Service<ViewRenderer, ViewRendererShape>()("adeptus/ViewRenderer") {}
