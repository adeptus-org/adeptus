import { Boolean as Bool, Context, Effect, Match, MutableRef, Option, Record, Result, Schema, Stream, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { heldAfter } from "../../core/effect/refs"
import { aborted } from "../../core/effect/signals"
import type { AnyRoute, Resources, ResourceState } from "../../core/route/Route"
import { routeResources } from "../../core/route/Route"
import { isRouteQuery, queryOfResource } from "../../core/query/RouteQuery"
import { LoadFailed } from "../../core/errors"
import type { DescribedView, ServerProps } from "../view/View"
import type { ReadyProps, ViewTools } from "../../dom/DomView"
import { RendererFamily, viewFamily } from "../view/View"
import { writeView } from "./TemplateHtml"
import type { ViewScope } from "../Markers"
import type { RenderedView, ServerViewTarget } from "../view/ViewRenderer"
import { InvalidTemplate } from "./errors"
import { componentRegions, liveNodes, nodeOf, pageResources, Region } from "./Nodes"
import { componentTemplateMeta, isInspectionEnabled, templateTemplateMeta } from "./Inspect"
import type { Attributes, Child, ClientNeedsOf, Fragment, NeedsOf, TemplateElement, TemplateNode, Text } from "./Nodes"
export { nodeOf, Region } from "./Nodes"
export type { Attr, Attributes, Child, ClientNeedsOf, Fragment, Needing, NeedsOf, TemplateElement, TemplateNode, Text } from "./Nodes"
import { describe, invalid } from "./Describe"
export { describe } from "./Describe"
export type { BranchCache, Writing } from "./Describe"
export { AttributeName, Description, TagName } from "./Description"
export type { AnyElement, Described, ElementDescription, Events, Ref, RefBinding, TextDescription } from "./Description"
import type { AnyElement, Following, RefBinding } from "./Description"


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

type Branches<A, E, NL, NR, NE, CL = never, CR = never, CE = never> = {
  readonly loading: () => Child<NL, CL>
  readonly ready: (value: A) => Child<NR, CR>
  readonly error: (error: Extract<ResourceState<A, E>, { _tag: "Failed" }>["error"]) => Child<NE, CE>
}

type RefOf<S> = [S] extends [ResourceState<infer A, infer E>] ? ResourceRef<A, E> : never

type TemplateResources<R extends AnyRoute> = R extends AnyRoute
  ? { readonly [K in keyof ReadyProps<R>["resources"]]: RefOf<ReadyProps<R>["resources"][K]> }
  : never

export type TemplatePage<R extends AnyRoute> = Pick<ReadyProps<R>, "data" | "dataKey" | "params" | "search" | "url" | "href" | "under"> & {
  readonly resources: TemplateResources<R>
}

const nothing: Fragment = { _tag: "Fragment", children: [] }

/** The services of the level a template is drawn in, on the `ui` it is drawn with: what
 * a component's declared services are resolved from. The renderer's own key. */
const levelOf = Symbol("effect-router/template/level")

/** When `attrs` has no `ref`, contextual typing can infer `CN` as `unknown`; collapse that to `never`. */
type RefNeeds<CN> = [unknown] extends [CN] ? never : CN

const draws = {
  /** An element, its attributes, and its children: it needs what they need. */
  el<
    T extends keyof HTMLElementTagNameMap,
    CN = never,
    const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
  >(
    tag: T, attrs: Attributes<HTMLElementTagNameMap[T], CN>, ...children: C
  ): TemplateElement<NeedsOf<C[number]>, RefNeeds<CN> | ClientNeedsOf<C[number]>> {
    return { _tag: "Element", tag, attrs, children: children.map((child) => nodeOf(child)) }
  },
  /** An SVG element created in the SVG XML namespace (`http://www.w3.org/2000/svg`), with its
   * attributes and children. Works identically in SSR HTML and browser DOM reconciliation. */
  svg<
    T extends keyof SVGElementTagNameMap,
    CN = never,
    const C extends ReadonlyArray<Child<unknown, unknown>> = ReadonlyArray<Child<unknown, unknown>>,
  >(
    tag: T, attrs: Attributes<SVGElementTagNameMap[T], CN>, ...children: C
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
  fragment<const C extends ReadonlyArray<Child<unknown, unknown>>>(...children: C): Fragment<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> {
    return { _tag: "Fragment", children: children.map((child) => nodeOf(child)) }
  },
  /** What a value that may be absent draws: nothing when it is. */
  option<A, N = never, CN = never>(value: Option.Option<A>, draw: (value: A) => Child<N, CN>): TemplateNode<N, CN> {
    return Option.match(value, { onNone: () => nothing, onSome: (present) => nodeOf(draw(present)) })
  },
  /** What a condition draws: nothing when it does not hold. It needs what it would
   * draw, drawn or not. */
  when<N = never, CN = never>(condition: boolean, draw: () => Child<N, CN>): TemplateNode<N, CN> {
    return condition ? nodeOf(draw()) : nothing
  },

  /** A resource's region: each of its states drawn by its branch, the value and the
   * error typed by the route. It needs what any of its branches needs. */
  stream<A, E, NL = never, NR = never, NE = never, CL = never, CR = never, CE = never, CA = never>(
    resource: ResourceRef<A, E>, branches: Branches<NoInfer<A>, NoInfer<E>, NL, NR, NE, CL, CR, CE>, attrs: Attributes<AnyElement, CA> = {},
  ): Region<NL | NR | NE, CL | CR | CE | RefNeeds<CA>> {
    const draw = (state: ResourceState<A, E>): TemplateNode<unknown, unknown> => nodeOf<unknown, unknown>(Match.valueTags(state, {
      Loading: (): Child<unknown, unknown> => branches.loading(),
      Ready: ({ value }): Child<unknown, unknown> => branches.ready(value),
      Failed: ({ error }): Child<unknown, unknown> => branches.error(error),
    }))
    return new Region(attrs, resource, () => draw(resource.state), state =>
      Effect.map(resource.decode(state), draw))
  },
}

/** What a template is drawn with: its elements, and the level it is drawn in. */
export type TemplateUI = typeof draws & { readonly [levelOf]: Context.Context<never> }

/** What a template is drawn with in a level of those services: `ui` for a component
 * drawn apart from any page, in a test (`Page.ui(Context.make(Drawer, drawer))`). */
export const uiIn = (services: Context.Context<never>): TemplateUI => Object.freeze({ ...draws, [levelOf]: services })

/**
 * Declares a module-level element ref behavior: runs inside the element's own Effect
 * `Scope` once placed in the browser DOM, and re-runs only when the element changes or
 * its explicit `capture` changes (compared field-by-field with `Equal.equals`).
 *
 * Services yielded inside `mount` flow into the view's `ClientNeeds` channel:
 * `WebRouter.layer` requires them (minus what layouts above the route provide), while
 * `ServerRouter.handler` never asks for them because refs never run during SSR.
 */
export function ref<E extends AnyElement = AnyElement>(): <R = never>(
  mount: (element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>,
) => () => RefBinding<E, Exclude<R, Scope.Scope>>
export function ref<E extends AnyElement, Capture>(): <R = never>(
  mount: (element: E, capture: Capture, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>,
) => (capture: Capture) => RefBinding<E, Exclude<R, Scope.Scope>>
export function ref<E extends AnyElement = AnyElement, Capture = void>() {
  const definition = Object.freeze({})
  return <R = never>(
    mount:
      | ((element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>)
      | ((element: E, capture: Capture, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>),
  ) =>
    function(capture?: Capture): RefBinding<E, Exclude<R, Scope.Scope>> {
      const hasCapture = arguments.length > 0
      return Object.freeze({
        _tag: "RefBinding",
        definition,
        capture,
        run: (element: E, tools: ViewTools, signal: AbortSignal) =>
          (hasCapture
            ? (mount as (element: E, capture: Capture, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>)(element, capture as Capture, tools, signal)
            : (mount as (element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, R>)(element, tools, signal)
          ) as Effect.Effect<unknown, never, Scope.Scope>,
      })
    }
}

// Components -------------------------------------------------------------------------

/** A component asked, as it was drawn, for a service no layout above its page, nor the
 * app, provides. The types refuse it (`WebRouter.define`): thrown only by a view whose
 * needs its type no longer says, or drawn with a `ui` of another level. */
export class ServiceNotProvided extends Schema.TaggedError<ServiceNotProvided>()("ServiceNotProvided", {
  /** The service's key. */
  service: Schema.String,
}) {
  override get message() {
    return `A component uses ${this.service}, which no layout above its page provides, nor the app.`
  }
}

/** What a component declares it uses, by the names its draw reads them under. */
export type Uses = Readonly<Record<string, Context.Key<never, unknown> | Context.Key<unknown, unknown>>>

/** Each declared service as the component's draw is handed it: its value. */
export type Resolved<U extends Uses> = { readonly [K in keyof U]: Context.Service.Shape<U[K]> }

/** What a component's uses ask of the layouts above its page: each service's identifier. */
export type UsesOf<U extends Uses> = { readonly [K in keyof U]: Context.Service.Identifier<U[K]> }[keyof U]

/** The refs of its services a component follows, by the names its draw reads their
 * values under. Each is a `SubscriptionRef`, of whatever it holds. */
export type Follows<F> = { readonly [K in keyof F]: SubscriptionRef.SubscriptionRef<HeldBy<F[K]>> }
type HeldBy<Ref> = Ref extends SubscriptionRef.SubscriptionRef<infer A> ? A : never

/** What each followed ref holds as the component is drawn. */
export type Now<F> = { readonly [K in keyof F]: HeldBy<F[K]> }

/** What each of a component's refs holds now, under its name. */
const heldNow = <F extends Follows<F>>(refs: F): Now<F> => {
  const now: { [K in keyof F]?: HeldBy<F[K]> } = {}
  for (const name of Object.keys(refs).filter((key): key is Extract<keyof F, string> => key in refs)) {
    now[name] = SubscriptionRef.getUnsafe<HeldBy<F[typeof name]>>(refs[name])
  }
  // Every name of the refs was given its value just above.
  return now as Now<F>
}

/** A ref as an element follows it: told of each value after the one it was drawn
 * with, until the element is a component's no longer. */
const following = <A>(ref: SubscriptionRef.SubscriptionRef<A>, drawn: A): Following => (tools, changed, until) =>
  tools.run(Effect.raceFirst(Stream.runForEach(heldAfter(ref, drawn), () => Effect.sync(changed)), aborted(until)))

/**
 * A component: a part of a template that declares the services it uses, by name, and
 * is handed them as it is drawn. The services are the level's it is drawn in: what a
 * layout above its page provides (`provides`, its guards) or the app does. Calling it
 * returns its nodes, marked with what it uses, and whatever the nodes it draws use: a
 * page that draws it under no layout that provides them does not compile, wherever the
 * component sits in the page (`WebRouter.define`).
 *
 * ```ts
 * const CompareButton = Page.component({ uses: { compare: CompareOpen } },
 *   (props: { label: string }, { compare }, ui) =>
 *     ui.el("button", { on: { click: () => compare.toggle } }, props.label))
 *
 * Page.template(product, (page, ui) => ui.el("main", {}, CompareButton(ui, { label: "Compare" })))
 * ```
 *
 * It is drawn with the `ui` of the template it is in, given first: nothing says which
 * level it is drawn in but that.
 *
 * With `follows`, it names the refs of its services whose values it draws, and is
 * handed what each holds. When one changes, the component is drawn again by itself:
 * its own element and what is under it, nothing else of its page. Nothing is followed
 * that it does not name, and nothing is derived: what it draws is a function of its
 * props, its services and those values.
 *
 * ```ts
 * const CompareCount = Page.component({
 *   uses: { compare: Compare },
 *   follows: ({ compare }) => ({ items: compare.items }),
 * }, (_props: {}, _services, ui, { items }) => ui.el("b", {}, items.length))
 * ```
 *
 * Its element stays while it is drawn again, as any element of a template described
 * again does: only what changed of it is written. It draws no resource's region
 * (`ui.stream`), which a page's own template does.
 */
export function component<const U extends Uses, F extends Follows<F>, P = {}, N = never, CN = never>(
  spec: { readonly uses: U; readonly follows: (services: Resolved<U>) => F },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateElement<N, CN>,
): (ui: TemplateUI, props: P) => TemplateElement<N | UsesOf<U>, CN>
export function component<const U extends Uses, P = {}, N = never, CN = never>(
  spec: { readonly uses: U },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI) => TemplateElement<N, CN>,
): (ui: TemplateUI, props: P) => TemplateElement<N | UsesOf<U>, CN>
export function component<U extends Uses, F extends Follows<F>, P, N, CN>(
  spec: { readonly uses: U; readonly follows?: (services: Resolved<U>) => F },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateElement<N, CN>,
) {
  return (ui: TemplateUI, props: P): TemplateElement<N | UsesOf<U>, CN> => {
    const level = ui[levelOf]
    const resolved = Record.map(spec.uses, (key) =>
      Option.getOrThrowWith(Context.getOption(level, key), () => new ServiceNotProvided({ service: key.key })))
    // Record.map keeps every name, but says one type for all: each is its own service's.
    const services = resolved as Resolved<U>
    const followed = Option.map(Option.fromUndefinedOr(spec.follows), (follows) => follows(services))
    const inspecting = isInspectionEnabled()
    const propOverride = MutableRef.make(Option.none<P>())
    const currentProps = (): P => Option.getOrElse(MutableRef.get(propOverride), () => props)
    const useKeys = Bool.match(inspecting, {
      onTrue: () => Object.keys(spec.uses),
      onFalse: () => [] as ReadonlyArray<string>,
    })

    return Option.match(followed, {
      // Nothing followed: a function of its props and services, drawn with its page.
      onNone: () => {
        if (!inspecting) return draw(props, services, ui, emptyNow<F>())
        const rooted = (): TemplateElement<N, CN> => {
          const root = { ...draw(currentProps(), services, ui, emptyNow<F>()) }
          componentTemplateMeta.set(root, {
            uses: useKeys,
            getProps: currentProps,
            getOriginalProps: () => props,
            hasPropOverride: () => Option.isSome(MutableRef.get(propOverride)),
            setProps: (next) => MutableRef.set(propOverride, Option.some(next as P)),
            resetProps: () => MutableRef.set(propOverride, Option.none()),
            getFollows: () => ({}),
            setFollow: () => Effect.void,
            drawAgain: rooted,
          })
          return root
        }
        return rooted()
      },
      onSome: (refs) => {
        const names = Object.keys(refs).filter((key): key is Extract<keyof F, string> => key in refs)
        // Regions created inside this component's own `draw` are marked so Describe rejects
        // them as `RegionInComponent`, whereas page-created regions projected via props stay valid.
        const innerUi: TemplateUI = Object.freeze({
          ...ui,
          [levelOf]: level,
          stream: ((resource, branches, attrs) => {
            const created = draws.stream(resource, branches, attrs)
            componentRegions.add(created)
            return created
          }) as typeof draws.stream,
        })
        // Its root, drawn with what its refs hold now: each drawing says the same of
        // itself, so the element it becomes is drawn again whenever one of them changes.
        const rooted = (): TemplateElement<N, CN> => {
          const now = heldNow(refs)
          const root = { ...draw(currentProps(), services, innerUi, now) }
          liveNodes.set(root, { follows: names.map((name) => following<HeldBy<F[typeof name]>>(refs[name], now[name])), again: rooted })
          if (inspecting) {
            componentTemplateMeta.set(root, {
              uses: useKeys,
              getProps: currentProps,
              getOriginalProps: () => props,
              hasPropOverride: () => Option.isSome(MutableRef.get(propOverride)),
              setProps: (next) => MutableRef.set(propOverride, Option.some(next as P)),
              resetProps: () => MutableRef.set(propOverride, Option.none()),
              getFollows: () => heldNow(refs),
              setFollow: (name, next) =>
                Option.match(Option.fromUndefinedOr(refs[name as keyof F]), {
                  onNone: () => Effect.void,
                  onSome: (ref) => SubscriptionRef.set(ref as SubscriptionRef.SubscriptionRef<unknown>, next),
                }),
              drawAgain: rooted,
            })
          }
          return root
        }
        return rooted()
      },
    })
  }
}
/** What a component that follows nothing is handed for it: nothing. */
const emptyNow = <F>(): Now<F> => Object.freeze({}) as Now<F>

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

/** What a template view describes: its tree. `N` is what its components use (client +
 * server), and `CN` is what its browser-only refs use (client only). */
export type TemplateView<Props, N = never, CN = never> = DescribedView<ServerProps<Props>, TemplateElement<unknown, unknown>, N, CN>

const templates = viewFamily<TemplateElement<unknown, unknown>>(TemplateFamily)

/** A route's page as a template: it can be written before a DOM exists, on a server.
 * It needs what the components it draws use, and on the client what its refs use. */
export const template = <R extends AnyRoute, N = never, CN = never>(
  route: R, draw: (page: TemplatePage<R>, tools: TemplateUI) => TemplateElement<N, CN>,
): TemplateView<ReadyProps<R>, N, CN> =>
  templates.view((props: ServerProps<ReadyProps<R>>) => {
    const inspecting = isInspectionEnabled()
    const dataOverride = MutableRef.make(Option.none<ReadyProps<R>["data"]>())
    const currentData = () => Option.getOrElse(MutableRef.get(dataOverride), () => props.data)

    const buildRoot = (): TemplateElement<unknown, unknown> => {
      const effectiveProps = { ...props, data: currentData() }
      const { page, issued } = pageOf(route, effectiveProps)
      // The app may return a previously constructed tree. Each draw has its own resource bindings.
      const drawn = draw(page, uiIn(props.services))
      const root = { ...drawn }
      if (issued.length) pageResources.set(root, new Set(issued))
      // A page that is one component that follows refs: its root is still that component's.
      for (const live of Option.toArray(Option.fromNullishOr(liveNodes.get(drawn)))) liveNodes.set(root, live)
      for (const cmp of Option.toArray(Option.fromNullishOr(componentTemplateMeta.get(drawn)))) componentTemplateMeta.set(root, cmp)
      if (inspecting) {
        templateTemplateMeta.set(root, {
          routeId: String(route.id),
          getData: currentData,
          getOriginalData: () => props.data,
          hasDataOverride: () => Option.isSome(MutableRef.get(dataOverride)),
          setData: (next) => MutableRef.set(dataOverride, Option.some(next as ReadyProps<R>["data"])),
          resetData: () => MutableRef.set(dataOverride, Option.none()),
          getParams: () => props.params,
          getSearch: () => props.search,
          drawAgain: buildRoot,
        })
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
 * `Page.screen<ErrorViewProps<E>>()((page, ui) => …)`. */
export function screen<P extends ViewTools = ViewTools>(): <N = never, CN = never>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement<N, CN>,
) => TemplateView<P, N, CN>
export function screen<P extends ViewTools = ViewTools>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement,
): TemplateView<P>
export function screen<P extends ViewTools>(given?: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement<unknown, unknown>) {
  const made = <N, CN>(draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement<N, CN>): TemplateView<P, N, CN> =>
    templates.view((props: TemplateScreen<P>) => {
      const drawn = draw(props, uiIn(props.services))
      const root = { ...drawn }
      for (const live of Option.toArray(Option.fromNullishOr(liveNodes.get(drawn)))) liveNodes.set(root, live)
      return root
    })
  return given === undefined ? made : made(given)
}

/** Whether a view is one of the router's templates. */
export const isTemplate = <Props>(view: DescribedView<Props>): view is DescribedView<Props, TemplateElement<unknown, unknown>> => templates.owns(view)

/** Writes a template for a server's render. */
export const renderTemplate = <Props>(view: DescribedView<Props, TemplateElement<unknown, unknown>>, input: NoInfer<Props>, target: ServerViewTarget): Result.Result<RenderedView, InvalidTemplate> =>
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
