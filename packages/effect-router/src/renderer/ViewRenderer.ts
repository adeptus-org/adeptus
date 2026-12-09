import { Context, Effect, Option, Predicate, Schema } from "effect"
import type { Scope } from "effect"
import type { ResourceState } from "../core/Route"
import type { DomView, ServerProps, View, ViewTools } from "../web/View"
import { RendererFamily, viewFamily } from "../web/View"
import type { DescribedView } from "../web/View"
import { RegionId, RenderId, ViewScope } from "./Markers"
import { templateRenderer } from "./template/adapter"
import type { InvalidTemplate } from "./template/errors"

/** A function, which a schema can only say is one: its type says the rest. */
const Fn = <F>() => Schema.declare((value): value is F => Predicate.isFunction(value))

/** What every view drawn before a document exists is given. */
const common = {
  url: Schema.URL,
  href: Fn<ViewTools["href"]>(),
}

/**
 * A route's input as a server's render hands it to a view, by what is drawn: a ready
 * page or layout, a frame or a loading view, an error view, or the app's not-found
 * view. Each page gives these fields its route's types; here they are any route's.
 */
export const ServerViewInput = Schema.Union([
  Schema.TaggedStruct("Ready", {
    ...common,
    params: Schema.Unknown,
    search: Schema.Unknown,
    data: Schema.Unknown,
    dataKey: Schema.Unknown,
    resources: Schema.Unknown,
  }),
  Schema.TaggedStruct("Frame", { ...common, params: Schema.Unknown, search: Schema.Unknown }),
  Schema.TaggedStruct("Failed", { ...common, error: Schema.Unknown, retry: Schema.Option(Fn<() => void>()) }),
  Schema.TaggedStruct("NotFound", { ...common, error: Schema.Unknown }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type ServerViewInput = typeof ServerViewInput.Type

/** Every field some kind of server input carries: what a renderer's description may read. */
export type ServerViewField = ServerViewInput extends infer Input ? Input extends unknown ? keyof Input : never : never

/** Where a view is written in a server's render. */
export const ServerViewTarget = Schema.Struct({
  /** This HTTP render. */
  render: RenderId,
  /** This layout, frame, or page within the render. */
  scope: ViewScope,
  /** Already written HTML for the outlet or the frame's slot, if the view holds one. */
  slots: Schema.Struct({ outlet: Schema.Option(Schema.String), frame: Schema.Option(Schema.String) }),
})
export type ServerViewTarget = typeof ServerViewTarget.Type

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

/** The renderer of an app: the router's templates unless the app provides another
 * (`Layer.succeed(ViewRenderer, renderer)`, at a mount or for a request). */
export const ViewRenderer = Context.Reference<ViewRendererShape>("effect-router/ViewRenderer", {
  defaultValue: () => templateRenderer,
})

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
