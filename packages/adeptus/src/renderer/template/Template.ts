import { Context, Effect, Match, MutableRef, Option, Record, Result, Schema } from "effect"
import type { Scope } from "effect"
import type { AnyRoute, IntentOf, Resources, ResourceState } from "../../core/route/Route"
import { CurrentTree, routeResources } from "../../core/route/Route"
import type { SearchOption } from "../../core/route/Href"
import { selfLinks } from "../../core/route/Links"
import { isRouteQuery } from "../../core/query/RouteQuery"
import { bindingOf } from "../../core/query/PublishedResource"
import { LoadFailed } from "../../core/errors"
import type { DescribedView, ServerProps } from "../view/View"
import type { ReadyProps, ViewTools } from "../view/DomHost"
import { RendererFamily, viewFamily } from "../view/View"
export { ServiceNotProvided } from "../view/ViewServices"
export type { Follows, Now, Resolved, Uses, UsesOf } from "../view/ViewServices"
import { writeView } from "./TemplateHtml"
import type { VoidTag } from "../Html"
import { slotAttributes, type ViewScope } from "../Markers"
import type { RenderedView, ServerViewTarget } from "../view/ViewRenderer"
import { InvalidTemplate } from "./errors"
import { levelOf, type redrawOf } from "./Component"
export type { LocalState } from "./LocalState"
import { nodeOf, Region } from "./Nodes"
import { inspecting } from "./MountInspection"
import { inspectedValue } from "./Inspect"
import type {
  Attributes,
  Child,
  ClientNeedsOf,
  Fragment,
  NeedsOf,
  TemplateRoot,
  TemplateElement,
  TemplateNode,
  Text,
} from "./Nodes"
export { nodeOf, Region } from "./Nodes"
export type {
  Attr,
  Attributes,
  Child,
  ClientNeedsOf,
  Fragment,
  Needing,
  NeedsOf,
  Component,
  TemplateRoot,
  TemplateElement,
  TemplateNode,
  Text,
} from "./Nodes"
import { describe, invalid } from "./Describe"
export { describe } from "./Describe"
export type { Writing } from "./Describe"
export type { Kept } from "./Kept"
export { AttributeName, Description, TagName } from "./Description"
export type { AnyElement, Described, ElementDescription, Events, Ref, RefBinding, TextDescription } from "./Description"
import type { AnyElement, RefBinding, RefTarget } from "./Description"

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

/** The family of the router's templates.
 *
 * @since 0.1.0
 * @category Components
 */
export const TemplateFamily = RendererFamily.make("adeptus/template")

type State = ResourceState<unknown, unknown>

/** A resource of the route, as a template names it: drawn only through `ui.stream`. */
class ResourceRef<A, E> {
  constructor(
    readonly name: string,
    readonly state: ResourceState<A, E>,
    private readonly codecs: () =>
      | { readonly success: Schema.Codec<A, unknown>; readonly error: Schema.Codec<E, unknown> }
      | undefined,
  ) {
    Object.freeze(this)
  }

  /** An incoming patch is accepted only by the query that owns this resource. */
  decode(next: State): Effect.Effect<ResourceState<A, E>, InvalidTemplate> {
    const codecs = this.codecs()
    if (!codecs) return Effect.fail(invalid("UnknownResource", this.name))
    switch (next._tag) {
      case "Loading":
        return Effect.succeed(next)
      case "Ready":
        return Schema.decodeUnknownEffect(Schema.toType(codecs.success))(next.value).pipe(
          Effect.map((value) => ({ _tag: "Ready" as const, value })),
          Effect.mapError((issue) => invalid("InvalidResource", `${this.name}: ${issue.message}`)),
        )
      case "Failed": {
        const error = next.error
        if (error._tag === "LoadDefect") return Effect.succeed({ _tag: "Failed", error })
        return Schema.decodeUnknownEffect(Schema.toType(codecs.error))(error.error).pipe(
          Effect.map((payload) => ({
            _tag: "Failed" as const,
            error: new LoadFailed({ routeId: error.routeId, error: payload }),
          })),
          Effect.mapError((issue) => invalid("InvalidResource", `${this.name}: ${issue.message}`)),
        )
      }
    }
  }
}

type Branches<A, E, NL, NR, NE, CL = never, CR = never, CE = never> = {
  readonly loading: () => Child<NL, CL>
  readonly ready: (value: A) => Child<NR, CR>
  readonly error: (error: Extract<ResourceState<A, E>, { _tag: "Failed" }>["error"]) => Child<NE, CE>
}

type RefOf<S> = [S] extends [ResourceState<infer A, infer E>] ? ResourceRef<A, E> : never

type TemplateResources<R extends AnyRoute> = R extends AnyRoute
  ? { readonly [K in keyof ReadyProps<R>["resources"]]: RefOf<ReadyProps<R>["resources"][K]> }
  : never

/** What a page's template is given: its route's `data`, `params`, `search`, address
 * and the page `under` it, each resource as a ref for `ui.stream`, `hrefSelf` for a
 * link to this level with another search, and `intent` for a submit button of one of
 * its actions.
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplatePage<R extends AnyRoute> = Pick<
  ReadyProps<R>,
  "data" | "dataKey" | "params" | "search" | "url" | "href" | "under"
> & {
  readonly resources: TemplateResources<R>
  /** Replace this level's search while retaining the path and other levels' declared fields. */
  readonly hrefSelf: (...args: SearchOption<ReadyProps<R>["search"]>) => string
  /** Native submitter attributes for an action declared on this route. */
  readonly intent: <K extends IntentOf<R>>(value: K) => { readonly name: "intent"; readonly value: K }
}

const intent = <K extends string>(value: K) => ({ name: "intent", value }) as const

const nothing: Fragment = { _tag: "Fragment", children: [] }

/** Collapse an absent ref's inferred unknown client requirement to never. */
type RefNeeds<CN> = [unknown] extends [CN] ? never : CN

const draws = {
  /** The element where a layout renders its active child. */
  outlet: (tag: Exclude<keyof HTMLElementTagNameMap, VoidTag> = "div"): TemplateElement =>
    draws.el(tag, { [slotAttributes.outlet]: "" }),
  /** An element, its attributes, and its children: it needs what they need. */
  el: <
    T extends keyof HTMLElementTagNameMap,
    CN = never,
    const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
  >(
    tag: T,
    attrs: Attributes<HTMLElementTagNameMap[T], CN>,
    ...children: C
  ): TemplateElement<NeedsOf<C[number]>, RefNeeds<CN> | ClientNeedsOf<C[number]>> => {
    return { _tag: "Element", tag, attrs, children: children.map((child) => nodeOf(child)) }
  },
  /** An SVG element created in the SVG XML namespace (`http://www.w3.org/2000/svg`), with its
   * attributes and children. Works identically in SSR HTML and browser DOM reconciliation. */
  svg<
    T extends keyof SVGElementTagNameMap,
    CN = never,
    const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
  >(
    tag: T,
    attrs: Attributes<SVGElementTagNameMap[T], CN>,
    ...children: C
  ): TemplateElement<NeedsOf<C[number]>, RefNeeds<CN> | ClientNeedsOf<C[number]>> {
    return { _tag: "Element", tag, ns: "svg", attrs, children: children.map((child) => nodeOf(child)) }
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
  fragment<const C extends ReadonlyArray<Child<unknown, unknown>>>(
    ...children: C
  ): Fragment<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> {
    return { _tag: "Fragment", children: children.map((child) => nodeOf(child)) }
  },
  /** What a value that may be absent draws: nothing when it is. */
  option: <A, N = never, CN = never>(
    value: Option.Option<A>,
    draw: (value: A) => Child<N, CN>,
  ): TemplateNode<N, CN> => {
    return Option.match(value, { onNone: () => nothing, onSome: (present) => nodeOf(draw(present)) })
  },
  /** What a condition draws: nothing when it does not hold. It needs what it would
   * draw, drawn or not. */
  when<N = never, CN = never>(condition: boolean, draw: () => Child<N, CN>): TemplateNode<N, CN> {
    return condition ? nodeOf(draw()) : nothing
  },

  /** Draws the current branch inside a `<div data-router-region>`. The third
   * argument sets attributes on that wrapper, the flex or grid item when the
   * parent uses either layout. It needs what any of its branches needs. */
  stream<A, E, NL = never, NR = never, NE = never, CL = never, CR = never, CE = never, CA = never>(
    resource: ResourceRef<A, E>,
    branches: Branches<NoInfer<A>, NoInfer<E>, NL, NR, NE, CL, CR, CE>,
    attrs: Attributes<AnyElement, CA> = {},
  ): Region<NL | NR | NE, CL | CR | CE | RefNeeds<CA>> {
    const draw = (state: ResourceState<A, E>): TemplateNode<unknown, unknown> =>
      nodeOf<unknown, unknown>(
        Match.valueTags(state, {
          Loading: (): Child<unknown, unknown> => branches.loading(),
          Ready: ({ value }): Child<unknown, unknown> => branches.ready(value),
          Failed: ({ error }): Child<unknown, unknown> => branches.error(error),
        }),
      )
    return new Region(
      attrs,
      resource,
      () => draw(resource.state),
      (state) => Effect.map(resource.decode(state), draw),
      false,
    )
  },
}

/** What a template is drawn with: its elements, and the level it is drawn in.
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplateUI = typeof draws & {
  readonly [levelOf]: { readonly services: Context.Context<never>; readonly inspecting: boolean }
  readonly [redrawOf]?: () => void
}

/** What a template is drawn with in a level of those services: `ui` for a component
 * drawn apart from any page, in a test (`Page.ui(Context.make(Drawer, drawer))`).
 *
 * @since 0.1.0
 * @category Components
 */
export const uiIn = (services: Context.Context<never>): TemplateUI =>
  Object.freeze({ ...draws, [levelOf]: { services, inspecting: inspecting(services) } })

/**
 * Declares a module-level element ref behavior: runs inside the element's own Effect
 * `Scope` once placed in the browser DOM, and re-runs only when the element changes or
 * its explicit `capture` changes (compared field-by-field with `Equal.equals`).
 *
 * `Page.ref<Element>()` calls `mount(element, tools, signal)`. To receive a
 * fourth argument, use `Page.ref<Element, Capture>()` and pass the capture
 * when binding the ref. The callback receives `(element, capture, tools, signal)`.
 *
 * Services yielded inside `mount` flow into the view's `ClientNeeds` channel:
 * `WebRouter.layer` requires them (minus what layouts above the route provide), while
 * `ServerRouter.handler` never asks for them because refs never run during SSR.
 *
 * @since 0.1.0
 * @category Components
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Page } from "@adeptus/core/web"
 *
 * const focus = Page.ref<HTMLHeadingElement>()((node) => Effect.sync(() => node.focus()))
 *
 * export const detail = Page.define({
 *   path: "/details",
 *   view: (_, ui) => ui.el("h1", { tabindex: -1, ref: focus() }, "Details"),
 * })
 * ```
 */
export function ref<E extends RefTarget = AnyElement>(): <R = never>(
  mount: ((element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>) & {
    readonly "For four arguments use Page.ref<Element, Capture>()"?: never
  },
) => () => RefBinding<E, Exclude<R, Scope.Scope>>
export function ref<E extends RefTarget, Capture>(): <R = never>(
  mount: (element: E, capture: Capture, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>,
) => (capture: Capture) => RefBinding<E, Exclude<R, Scope.Scope>>
export function ref<E extends RefTarget, Args extends [] | [unknown]>() {
  const definition = Object.freeze({})
  return <R = never>(
    mount: (element: E, ...args: [...Args, ViewTools, AbortSignal]) => Effect.Effect<unknown, never, R>,
  ) =>
    (...args: Args): RefBinding<E, R> =>
      Object.freeze({
        _tag: "RefBinding",
        definition,
        capture: args[0],
        run: (element: E, tools: ViewTools, signal: AbortSignal) => mount(element, ...args, tools, signal),
      })
}

export { component } from "./Component"

/** What a screen's template (`Page.screen`) is given: the props of its view that a
 * server's render can hand it too.
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplateScreen<P extends ViewTools> = ServerProps<P>

// Templates ------------------------------------------------------------------------

/** What a template is given: its route's input with each resource named for `ui.stream`. */

const pageOf = <R extends AnyRoute>(route: R, props: ServerProps<ReadyProps<R>>) => {
  // Standalone renderer calls supply their own props and use the declared route.
  let contracts: Resources | undefined
  const refs = Object.freeze(
    Record.map(
      props.resources ?? {},
      (state: State, name) =>
        new ResourceRef(name, state, () => {
          return Option.match(bindingOf(state), {
            onSome: ({ query }) => query.source.definition,
            onNone: () => {
              contracts ??= route[routeResources]({ data: props.data, params: props.params, search: props.search })
              return Option.getOrUndefined(
                Option.map(
                  Option.liftPredicate(contracts[name], isRouteQuery),
                  (resource) => resource.source.definition,
                ),
              )
            },
          })
        }),
    ),
  )
  let links: ReturnType<typeof selfLinks> | undefined
  const hrefSelf = (options?: unknown) => {
    links ??= selfLinks(Context.get(props.services, CurrentTree), route, props.url)
    return links(options)
  }
  // Record.map preserves every key, but its return type describes a homogeneous record.
  // Each key keeps its own state and the success/error codecs of that state's bound query.
  const page: TemplatePage<R> = Object.freeze({
    ...props,
    hrefSelf,
    intent,
    resources: refs as TemplatePage<R>["resources"],
  })
  const issued = Object.values<ResourceRef<unknown, unknown>>(refs)
  return { page, issued }
}

/** What a template view describes: its tree. `N` is what its components use (client +
 * server), and `CN` is what its browser-only refs use (client only).
 *
 * @since 0.1.0
 * @category Components
 */
export type TemplateView<Props, N = never, CN = never> = DescribedView<
  ServerProps<Props>,
  TemplateRoot<unknown, unknown>,
  N,
  CN
>

const templates = viewFamily<TemplateRoot<unknown, unknown>>(TemplateFamily)

/** A route's page as a template: it can be written before a DOM exists, on a server.
 * It needs what the components it draws use, and on the client what its refs use.
 *
 * @since 0.1.0
 * @category Components
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Route } from "@adeptus/core"
 * import { Page } from "@adeptus/core/web"
 *
 * const trail = Route.define({
 *   id: "trail",
 *   params: Schema.Struct({ name: Schema.String }),
 *   load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
 * })
 *
 * export const trailView = Page.template(trail, (page, ui) =>
 *   ui.el("article", {},
 *     ui.el("h1", {}, page.params.name),
 *     ui.el("p", {}, page.data)))
 * ```
 */
export const template = <R extends AnyRoute, N = never, CN = never>(
  route: R,
  draw: (page: TemplatePage<R>, tools: TemplateUI) => TemplateRoot<N, CN>,
): TemplateView<ReadyProps<R>, N, CN> =>
  templates.view((props: ServerProps<ReadyProps<R>>) => {
    const data = inspecting(props.services) ? inspectedValue(props.data) : undefined

    const buildRoot = (): TemplateRoot<unknown, unknown> => {
      const effectiveProps = data ? { ...props, data: data.current() } : props
      const { page, issued } = pageOf(route, effectiveProps)
      // The app may return a previously constructed tree. Each draw has its own resource bindings.
      const drawn = draw(page, uiIn(props.services))
      // What its regions may name goes with its root. A page that is one component that
      // follows refs keeps that component's `live` on its root.
      const own = { ...drawn, ...(issued.length ? { resources: new Set<object>(issued) } : {}) }
      const root: TemplateRoot<unknown, unknown> =
        data === undefined
          ? own
          : {
              ...own,
              inspected: {
                ...drawn.inspected,
                template: {
                  routeId: props.routeId,
                  getData: data.current,
                  getOriginalData: data.original,
                  hasDataOverride: data.active,
                  setData: data.set,
                  resetData: data.reset,
                  getParams: () => props.params,
                  getSearch: () => props.search,
                  drawAgain: buildRoot,
                },
              },
            }
      return root
    }
    return buildRoot()
  })

/** A loading, error, frame or not-found view. Browser-only work belongs in events or
 * refs. It is drawn in no level (its route has not loaded, or failed): its components
 * are handed the app's own services, and what they use is asked of the app, whatever
 * the layouts above its route provide.
 *
 * Given its draw at once, it uses no service. One whose components or refs do is made
 * in two steps, its props said first and what it uses read off its draw:
 * `Page.screen<ErrorViewProps<E>>()((page, ui) => …)`.
 *
 * @since 0.1.0
 * @category Components
 * @example
 * ```ts
 * import { App, Page } from "@adeptus/core/web"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Home") })
 *
 * export const app = App.define({
 *   pages: [home],
 *   screens: { notFound: Page.screen((_, ui) => ui.el("h1", {}, "Nothing here")) },
 * })
 * ```
 */
export function screen<P extends ViewTools = ViewTools>(): <N = never, CN = never>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateRoot<N, CN>,
) => TemplateView<P, N, CN>
export function screen<P extends ViewTools = ViewTools>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateRoot,
): TemplateView<P>
export function screen<P extends ViewTools>(
  given?: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateRoot<unknown, unknown>,
) {
  const made = <N, CN>(
    draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateRoot<N, CN>,
  ): TemplateView<P, N, CN> =>
    templates.view((props: TemplateScreen<P>) => {
      // Its own root: a component's that follows refs keeps its `live`.
      return { ...draw(props, uiIn(props.services)) }
    })
  return given === undefined ? made : made(given)
}

/** Whether a view is one of the router's templates. */
export const isTemplate = <Props>(
  view: DescribedView<Props>,
): view is DescribedView<Props, TemplateRoot<unknown, unknown>> => templates.owns(view)

/** Writes a template for a server's render: its HTML, and the regions that stream.
 * A template that breaks a rule of HTML is an `InvalidTemplate` failure.
 *
 * @since 0.1.0
 * @category Components
 */
export const renderTemplate = <Props>(
  view: DescribedView<Props, TemplateRoot<unknown, unknown>>,
  input: NoInfer<Props>,
  target: ServerViewTarget,
): Result.Result<RenderedView<InvalidTemplate>, InvalidTemplate> =>
  Result.flatMap(
    describe(view.describe(input), {
      server: true,
      render: Option.some(target.render),
      prefix: target.scope,
      cache: Option.none(),
    }),
    (described) => writeView(described, target),
  )

export type { ViewScope }

/** The inputs a template's ready view was last drawn with: what its kept branches belong to. */
export interface Inputs {
  readonly data: unknown
  readonly search: unknown
}
export const lastInputs = (inputs: Inputs) => MutableRef.make(inputs)
