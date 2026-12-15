import { Option, Schema } from "effect"
import type { Effect, Scope } from "effect"
import type { ResourceState } from "../../core/route/Route"
import { RendererFamily, viewFamily } from "./View"
import type {
  DescribedView,
  DomView,
  ElementOf,
  NodeOf,
  ServerProps,
  ServerViewInput,
  ServerViewTarget,
  View,
  ViewTools,
} from "./View"
import type { RegionId } from "../Markers"

export { ServerViewInput, ServerViewTarget } from "./View"
export type { ServerViewField } from "./View"

/** An opt-in HTML fragment for a named resource of this route, written when its state
 * arrives. Its id is unique within the render.
 *
 * @since 0.1.0
 * @category Server
 */
export interface RegionWriter<E = ViewRenderFailed> {
  readonly name: string
  readonly id: RegionId
  readonly html: (state: ResourceState<unknown, unknown>) => Effect.Effect<string, E>
}

/** A view written by a server's render, and its regions that stream.
 *
 * @since 0.1.0
 * @category Server
 */
export interface RenderedView<E = ViewRenderFailed> {
  readonly html: string
  readonly regions: ReadonlyArray<RegionWriter<E>>
}

/** A renderer could not write a view: what it failed with, kept as its cause.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ViewRenderFailed
  extends /*#__PURE__*/ Schema.TaggedError<ViewRenderFailed>()("ViewRenderFailed", {
    cause: /*#__PURE__*/ Schema.Defect(),
  }) {}

/** A renderer keeps the specific reason for failure in the cause.
 *
 * @since 0.1.0
 * @category Errors
 */
export type ViewRenderError = ViewRenderFailed

export { ViewNotRendered } from "./ViewNotRendered"

/** A view as a server's render is handed it: one of its own DOM code, which only the
 * browser draws, or one described for a renderer's family.
 *
 * @since 0.1.0
 * @category Server
 */
export type ServerView<Input> = DomView<never> | DescribedView<Input>

/**
 * What draws route views for a host and writes them on a server.
 *
 * `mount` is the synchronous edge with the host (`T`'s, the DOM on the web): it returns
 * the view's root, and what a
 * view's own code throws reaches the outlet as the view's failure. `adopt` is the
 * server's HTML for this view, if the document has it. `render` writes a view for a
 * server's render, in the request's scope: `None` declines it, and the client draws it.
 *
 * @since 0.1.0
 * @category Ports
 */
export interface ViewRendererShape<T extends ViewTools = ViewTools> {
  readonly mount: <P extends T>(view: View<P>, props: P, adopt: Option.Option<ElementOf<T>>) => NodeOf<T>
  readonly render: <Input extends ServerViewInput>(
    view: ServerView<NoInfer<Input>>,
    input: Input,
    target: ServerViewTarget,
  ) => Effect.Effect<Option.Option<RenderedView>, ViewRenderError, Scope.Scope>
}

/**
 * Views of another library, described for its renderer: `view(describe)` makes a
 * route's view that only that family's renderer draws, and `get` gives the description
 * a view of this family has for an input. Each family recognizes the views it constructed.
 *
 * @since 0.1.0
 * @category Ports
 * @example
 * ```ts
 * import { rendererViews, type ServerView } from "@adeptus/core/renderer"
 * import type { ViewTools } from "@adeptus/core/web"
 *
 * // A family whose views are described as a string of markup.
 * const markup = rendererViews<string>("app/markup")
 * export const greeting = markup.view<ViewTools & { readonly data: string }>((page) => `<h1>${page.data}</h1>`)
 *
 * // Its renderer reads the description of a view of its own family, and none of another's.
 * export const markupOf = <P>(view: ServerView<P>, input: P) => markup.get(view, input)
 * ```
 */
export const rendererViews = <Description>(family: string) => {
  const name = RendererFamily.make(family)
  const members = viewFamily<Description>(name)
  return {
    family: name,
    view<P extends ViewTools>(
      describe: (page: ServerProps<P>) => Description,
    ): DescribedView<ServerProps<P>, Description, never, never> {
      return members.view(describe)
    },
    get<P>(view: ServerView<P>, input: NoInfer<P>): Option.Option<Description> {
      return members.owns(view) ? Option.some(view.describe(input)) : Option.none()
    },
  }
}
