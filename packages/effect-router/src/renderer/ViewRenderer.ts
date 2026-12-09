import { Context, Effect, Option, Predicate, Schema } from "effect"
import type { Scope } from "effect"
import { unsafeCoerce } from "../core/coerce"
import type { ResourceState } from "../core/Route"
import type { View, ViewTools } from "../web/View"
import { described, RendererFamily } from "../web/View"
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

/** A view of a family no renderer of this app draws, asked to be mounted. */
export class ViewNotRendered extends Schema.TaggedError<ViewNotRendered>()("ViewNotRendered", {
  family: Schema.String,
}) {
  override get message() {
    return `Mount views of ${this.family} with the ViewRenderer layer that draws them`
  }
}

/**
 * What draws route views on the web and writes them on a server.
 *
 * `mount` is the synchronous edge with the DOM: it returns the view's root, and what a
 * view's own code throws reaches the outlet as the view's failure. `adopt` is the
 * server's HTML for this view, if the document has it. `render` writes a view for a
 * server's render, in the request's scope: `None` declines it, and the client draws it.
 */
export interface ViewRendererShape {
  readonly mount: <P extends ViewTools>(view: View<P>, props: P, adopt: Option.Option<Element>) => Node
  readonly render: (
    view: View<never>, input: ServerViewInput, target: ServerViewTarget,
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
 * a view of this family has for an input. Told apart by the family's name.
 */
export const rendererViews = <Description>(family: string) => {
  const name = RendererFamily.make(family)
  return {
    family: name,
    view<P extends ViewTools>(describe: (page: Pick<P, Extract<keyof P, ServerViewField>>) => Description): DescribedView<P, Description> {
      return described(name, describe)
    },
    get(view: View<never>, input: object): Option.Option<Description> {
      return Option.map(
        Option.filter(Option.liftPredicate(view, (one): one is DescribedView<never> => one._tag === "DescribedView"), (one) => one.family === name),
        // The router gives each view the input of its own route on both platforms.
        (one) => unsafeCoerce<(input: object) => Description>(one.describe)(input),
      )
    },
  }
}
