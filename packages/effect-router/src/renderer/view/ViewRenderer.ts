import { Context, Option, Schema } from "effect"
import type { Effect, Scope } from "effect"
import type { ResourceState } from "../../core/route/Route"
import { RendererFamily, viewFamily } from "./View"
import type { DescribedView, DomView, ServerProps, ServerViewInput, ServerViewTarget, View, ViewTools } from "./View"
import type { RegionId } from "../Markers"
import type { InvalidTemplate } from "../template/errors"

export { ServerViewInput, ServerViewTarget } from "./View"
export type { ServerViewField } from "./View"

/** An opt-in HTML fragment for a named resource of this route, written when its state
 * arrives. Its id is unique within the render. */
export interface RegionWriter {
  readonly name: string
  readonly id: RegionId
  readonly html: (state: ResourceState<unknown, unknown>) => Effect.Effect<string, ViewRenderError>
}

/** A view written by a server's render, and its regions that stream. */
export interface RenderedView {
  readonly html: string
  readonly regions: ReadonlyArray<RegionWriter>
}

/** A renderer could not write a view: what it failed with, kept as its cause. */
export class ViewRenderFailed extends Schema.TaggedError<ViewRenderFailed>()("ViewRenderFailed", {
  cause: Schema.Defect(),
}) {}

/** What writing a view can fail with: a template that breaks a rule, or a renderer's own failure. */
export type ViewRenderError = InvalidTemplate | ViewRenderFailed

export { ViewNotRendered } from "./ViewNotRendered"

/**
 * What draws route views on the web and writes them on a server.
 *
 * `mount` is the synchronous edge with the DOM: it returns the view's root, and what a
 * view's own code throws reaches the outlet as the view's failure. `adopt` is the
 * server's HTML for this view, if the document has it. `render` writes a view for a
 * server's render, in the request's scope: `None` declines it, and the client draws it.
 */
export type ServerView<Input> = DomView<never> | DescribedView<Input>

export interface ViewRendererShape {
  readonly mount: <P extends ViewTools>(view: View<P>, props: P, adopt: Option.Option<Element>) => Node
  readonly render: <Input extends ServerViewInput>(
    view: ServerView<NoInfer<Input>>, input: Input, target: ServerViewTarget,
  ) => Effect.Effect<Option.Option<RenderedView>, ViewRenderError, Scope.Scope>
}

/** The renderer of an app, as a service the outlet and a server's render ask for: the
 * router's templates (`effect-router/renderer/template`'s `layer`, which
 * `WebRouter.platform` gives by default) or another
 * (`Layer.succeed(ViewRenderer, renderer)`, at a mount or for a request). */
export class ViewRenderer extends Context.Service<ViewRenderer, ViewRendererShape>()("effect-router/ViewRenderer") {}

/**
 * Views of another library, described for its renderer: `view(describe)` makes a
 * route's view that only that family's renderer draws, and `get` gives the description
 * a view of this family has for an input. Each family recognizes the views it constructed.
 */
export const rendererViews = <Description>(family: string) => {
  const name = RendererFamily.make(family)
  const members = viewFamily<Description>(name)
  return {
    family: name,
    view<P extends ViewTools>(describe: (page: ServerProps<P>) => Description): DescribedView<ServerProps<P>, Description> {
      return members.view(describe)
    },
    get<P>(view: ServerView<P>, input: NoInfer<P>): Option.Option<Description> {
      return members.owns(view) ? Option.some(view.describe(input)) : Option.none()
    },
  }
}
