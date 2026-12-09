import { Effect, Match, MutableRef, Option, Record, Result, Schema } from "effect"
import type { AnyRoute, Resources, ResourceState } from "../../core/route/Route"
import { routeResources } from "../../core/route/Route"
import { isRouteQuery, queryOfResource } from "../../core/query/RouteQuery"
import { LoadFailed } from "../../core/errors"
import type { DescribedView, ReadyProps, ServerProps, ViewTools } from "../view/View"
import { RendererFamily, viewFamily } from "../view/View"
import { writeView } from "./TemplateHtml"
import { RenderId } from "../Markers"
import type { ViewScope } from "../Markers"
import type { RenderedView, ServerViewTarget } from "../view/ViewRenderer"
import { InvalidTemplate } from "./errors"
import { nodeOf, pageResources, Region } from "./Nodes"
import type { Attributes, Child, Fragment, TemplateElement, TemplateNode, Text } from "./Nodes"
export { nodeOf, Region } from "./Nodes"
export type { Attr, Attributes, Child, Fragment, TemplateElement, TemplateNode, Text } from "./Nodes"
import { describe, invalid } from "./Describe"
export { describe } from "./Describe"
export type { BranchCache, Writing } from "./Describe"
export { AttributeName, Description, TagName } from "./Description"
export type { Described, ElementDescription, Events, Ref, TextDescription } from "./Description"


/**
 * Templates: a view written as a tree of plain values (`ui.el`, `ui.stream`), which
 * the server writes as HTML and the browser mounts over that same HTML. A template is a
 * `DescribedView` of the template family: a value with a tag, never a function with
 * something attached, so the renderer tells it apart by its tag alone.
 *
 * What goes on the wire is a schema (`Description`): the names of its elements and
 * attributes are checked by their own schemas, and a template that breaks a rule is
 * an `InvalidTemplate`, in the error channel, never a throw.
 */

/** The family of the router's templates. */
export const TemplateFamily = RendererFamily.make("effect-router/template")

type State = ResourceState<unknown, unknown>

/** A resource of the route, as a template names it: drawn only through `ui.stream`. */
class ResourceRef<A, E> {
  constructor(
    readonly name: string,
    readonly state: ResourceState<A, E>,
    private readonly codecs: () => { readonly success: Schema.Codec<A, unknown>; readonly error: Schema.Codec<E, unknown> } | undefined,
  ) {
    Object.freeze(this)
  }

  /** An incoming patch is accepted only by the query that owns this resource. */
  decode(next: State): Effect.Effect<ResourceState<A, E>, InvalidTemplate> {
    const codecs = this.codecs()
    if (!codecs) return Effect.fail(invalid("UnknownResource", this.name))
    switch (next._tag) {
      case "Loading": return Effect.succeed(next)
      case "Ready": return Schema.decodeUnknownEffect(Schema.toType(codecs.success))(next.value).pipe(
        Effect.map(value => ({ _tag: "Ready" as const, value })),
        Effect.mapError(issue => invalid("InvalidResource", `${this.name}: ${issue.message}`)),
      )
      case "Failed": {
        const error = next.error
        if (error._tag === "LoadDefect") return Effect.succeed({ _tag: "Failed", error })
        return Schema.decodeUnknownEffect(Schema.toType(codecs.error))(error.error).pipe(
          Effect.map(payload => ({ _tag: "Failed" as const, error: new LoadFailed({ routeId: error.routeId, error: payload }) })),
          Effect.mapError(issue => invalid("InvalidResource", `${this.name}: ${issue.message}`)),
        )
      }
    }
  }
}

type Branches<A, E> = {
  readonly loading: () => Child
  readonly ready: (value: A) => Child
  readonly error: (error: Extract<ResourceState<A, E>, { _tag: "Failed" }>["error"]) => Child
}

type RefOf<S> = [S] extends [ResourceState<infer A, infer E>] ? ResourceRef<A, E> : never

type TemplateResources<R extends AnyRoute> = R extends AnyRoute
  ? { readonly [K in keyof ReadyProps<R>["resources"]]: RefOf<ReadyProps<R>["resources"][K]> }
  : never

export type TemplatePage<R extends AnyRoute> = Pick<ReadyProps<R>, "data" | "dataKey" | "params" | "search" | "url" | "href"> & {
  readonly resources: TemplateResources<R>
}

const nothing: Fragment = { _tag: "Fragment", children: [] }

const ui = {
  /** An element, its attributes, and its children. */
  el(tag: keyof HTMLElementTagNameMap, attrs: Attributes, ...children: ReadonlyArray<Child>): TemplateElement {
    return { _tag: "Element", tag, attrs, children: children.map(nodeOf) }
  },
  /** Read a resource in the surrounding template. Later values update the view
   * during client reconciliation without introducing a streamed HTML region. */
  read<A, E>(resource: ResourceRef<A, E>): ResourceState<A, E> {
    return resource.state
  },
  /** Text, said as a node. */
  text(text: string): Text {
    return { _tag: "Text", text }
  },
  /** Children side by side, with no element around them. */
  fragment(...children: ReadonlyArray<Child>): Fragment {
    return { _tag: "Fragment", children: children.map(nodeOf) }
  },
  /** What a value that may be absent draws: nothing when it is. */
  option<A>(value: Option.Option<A>, draw: (value: A) => Child): TemplateNode {
    return Option.match(value, { onNone: () => nothing, onSome: (present) => nodeOf(draw(present)) })
  },
  /** What a condition draws: nothing when it does not hold. */
  when(condition: boolean, draw: () => Child): TemplateNode {
    return condition ? nodeOf(draw()) : nothing
  },

  /** A resource's region: each of its states drawn by its branch, the value and the error typed by the route. */
  stream<A, E>(resource: ResourceRef<A, E>, branches: Branches<NoInfer<A>, NoInfer<E>>, attrs: Attributes = {}): Region {
    const draw = (state: ResourceState<A, E>): TemplateNode => nodeOf(Match.valueTags(state, {
      Loading: () => branches.loading(),
      Ready: ({ value }) => branches.ready(value),
      Failed: ({ error }) => branches.error(error),
    }))
    return new Region(attrs, resource, () => draw(resource.state), state =>
      Effect.map(resource.decode(state), draw))
  },
}
export type TemplateUI = typeof ui

export type TemplateScreen<P extends ViewTools> = ServerProps<P>

// Templates ------------------------------------------------------------------------

/** What a template is given: its route's input with each resource named for `ui.stream`. */

const pageOf = <R extends AnyRoute>(route: R, props: ServerProps<ReadyProps<R>>) => {
  // Standalone renderer calls supply their own props and use the declared route.
  let contracts: Resources | undefined
  const refs = Object.freeze(Record.map(props.resources ?? {}, (state: State, name) => new ResourceRef(name, state, () => {
    const bound = queryOfResource(state)
    if (bound) return bound.source.definition
    contracts ??= route[routeResources]({ data: props.data, params: props.params, search: props.search })
    const resource = contracts[name]
    return isRouteQuery(resource) ? resource.source.definition : undefined
  })))
  // Record.map preserves every key, but its return type describes a homogeneous record.
  // Each key keeps its own state and the success/error codecs of that state's bound query.
  const page: TemplatePage<R> = Object.freeze({ ...props, resources: refs as TemplatePage<R>["resources"] })
  const issued = Object.values<ResourceRef<unknown, unknown>>(refs)
  return { page, issued }
}

/** What a template view describes: its tree. */
export type TemplateView<Props> = DescribedView<ServerProps<Props>, TemplateElement>

const templates = viewFamily<TemplateElement>(TemplateFamily)

/** A route's page as a template: it can be written before a DOM exists, on a server. */
export const template = <R extends AnyRoute>(
  route: R, draw: (page: TemplatePage<R>, tools: TemplateUI) => TemplateElement,
): TemplateView<ReadyProps<R>> =>
  templates.view((props: ServerProps<ReadyProps<R>>) => {
    const { page, issued } = pageOf(route, props)
    // The app may return a previously constructed tree. Each draw has its own resource bindings.
    const root = { ...draw(page, ui) }
    if (issued.length) pageResources.set(root, new Set(issued))
    return root
  })

/** A loading, error, frame or not-found view. Browser-only work belongs in events or refs. */
export const screen = <P extends ViewTools = ViewTools>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement,
): TemplateView<P> =>
  templates.view((props: TemplateScreen<P>) => ({ ...draw(props, ui) }))

/** Whether a view is one of the router's templates. */
export const isTemplate = <Props>(view: DescribedView<Props>): view is DescribedView<Props, TemplateElement> => templates.owns(view)

/** The scope a server's render marked an adopted root with. */
export const scopeOf = (root: Option.Option<Element>): string =>
  Option.getOrElse(Option.flatMap(root, (element) => Option.fromNullishOr(element.getAttribute("data-router-scope"))), () => "")

/** The render that wrote an adopted root, if one did. */
export const renderOf = (root: Option.Option<Element>): Option.Option<RenderId> =>
  Option.flatMap(root, (element) =>
    Option.flatMap(Option.fromNullishOr(element.getAttribute("data-router-render")), (text) => Schema.decodeUnknownOption(RenderId)(text)))

/** Writes a template for a server's render. */
export const renderTemplate = <Props>(view: DescribedView<Props, TemplateElement>, input: NoInfer<Props>, target: ServerViewTarget): Result.Result<RenderedView, InvalidTemplate> =>
  Result.flatMap(
    describe(view.describe(input), { render: Option.some(target.render), prefix: target.scope, cache: Option.none() }),
    (described) => writeView(described, target),
  )

export type { ViewScope }

/** The inputs a template's ready view was last drawn with: what its kept branches belong to. */
export interface Inputs {
  readonly data: unknown
  readonly search: unknown
}
export const lastInputs = (inputs: Inputs) => MutableRef.make(inputs)
