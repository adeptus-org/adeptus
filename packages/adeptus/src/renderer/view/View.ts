import type { Effect, SubscriptionRef } from "effect"
import { Context, Match, Option, Predicate, Schema } from "effect"
import type { Source } from "../../core/query/Query"
import type { CacheKey } from "../../core/store/Store"
import type { InvalidRouteParams, InvalidSearch, LoadError, ViewUnavailable } from "../../core/errors"
import type { redrawFailed } from "../../core/cache/CacheKey"
import { RouteId } from "../../core/Ids"
import { ActionStatus } from "../../core/route/Route"
import { Values } from "../../core/route/Schemas"
import type {
  ActionFailureOf,
  ActionResultOf,
  AnyRoute,
  DataOf,
  HrefBuilder,
  IntentOf,
  LinkStatus,
  ParamsOf,
  ResourcesOf,
  SearchOf,
} from "../../core/route/Route"
import { RenderId, ViewScope } from "../Markers"

/**
 * What a view is, for whatever draws it: the tools every view is given, the props a
 * route's views are given, and the two kinds of view (`DomView`, `DescribedView`). The
 * renderer port (`ViewRenderer`) and the web both read these; neither defines them for
 * the other, so the web depends on the renderer and never the other way.
 */

/** How a view follows a link's state, besides its address.
 *
 * @since 0.1.0
 * @category Views
 */
export interface LinkStateOptions {
  /** Tells apart two links to one address: the link's own `data-router-link`. */
  readonly key?: string
  /** Stops following before the view goes: when what shows the link does (a row
   * taken out of a list that stays). */
  readonly until?: AbortSignal
}

/** How a view follows a service's ref.
 *
 * @since 0.1.0
 * @category Views
 */
export interface FollowOptions {
  /** Stops following before the view goes: when what follows it does. */
  readonly until?: AbortSignal
}

/** Internal to the web renderer. An element ref can disappear while its page stays mounted.
 *
 * @since 0.1.0
 * @category Views
 */
export const withLifetime = Symbol("ViewTools.withLifetime")

/** Internal to the web renderer. Runs what a renderer holds back until its view is put
 * where it is shown: at once, when it already is. */
export const whenPlaced = Symbol("ViewTools.whenPlaced")

/** Internal to the web renderer. A mount that can draw another view in its place (the
 * same route's, once the app's code changed in development) says how: told the view,
 * it draws it over what it drew, keeping its elements and its components' state, and
 * says whether it could. */
export const viewSwaps = Symbol("ViewTools.viewSwaps")
/** Draws `view` in place of the one a mount drew; false when the mount cannot. */
export type ViewSwap = (view: View<never>) => boolean

/**
 * What a host draws with, as types only: the node a view of its own code returns, and
 * the element an element ref is. The browser's is `dom/`'s `DomHost`; a test's, or a
 * native one, is another. Nothing here names one: what a view is does not depend on
 * where it is drawn.
 *
 * @since 0.1.0
 * @category Ports
 */
export interface Host {
  readonly node: unknown
  readonly element: unknown
}

/** What every view is given besides its own data, whatever host draws it. A host adds
 * its own tools to these (the browser's `DomViewTools`: its document, a button's state).
 *
 * @since 0.1.0
 * @category Ports
 */
export interface ViewTools<out H extends Host = Host> {
  /** The host the view is drawn for: a type, never a value. */
  readonly "~host"?: H
  readonly [withLifetime]?: (signal: AbortSignal) => ViewTools<H>
  readonly [whenPlaced]?: (run: () => void) => void
  readonly [viewSwaps]?: (swap: ViewSwap) => void
  readonly [redrawFailed]?: (error: unknown) => void
  /** The address of the screen on display, read as it is asked: it follows the screen
   * when only its query changes in place, and when another page is drawn under a
   * layout that stays. In a view's props it is the address it was drawn with, as its
   * `data` is; `onUpdate` and `onPage` bring what changes. */
  readonly url: URL
  /** Aborted when this view, or the element ref receiving these tools, is unmounted. */
  readonly signal: AbortSignal
  /** Calls `listener` now and whenever the state of a link changes, for as long
   * as the view is on screen. */
  readonly linkState: (href: string, listener: (state: LinkStatus) => void, options?: LinkStateOptions) => void
  /** `history: "replace"` takes the current entry's place: what a page's own state in
   * its query (`?open=notes`) wants, so Back does not walk through every change. */
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "auto" | "push" | "replace" },
  ) => void
  /** Back and Forward, as the reader's own. */
  readonly back: () => void
  readonly forward: () => void
  /** The address of the history's entry `delta` steps from this one (`-1`: where Back
   * goes), when it has one there that is this document's. What a link that closes a
   * page reads, to go back to where the reader came from when that is one of its own:
   * `Option.match(tools.urlAt(-1), { onSome: tools.back, onNone: () => tools.navigate("/") })`. */
  readonly urlAt: (delta: number) => Option.Option<URL>
  /** Follow the route's action on the current path. For one button, use submitState. */
  readonly actionState: <R extends AnyRoute, K extends IntentOf<R>>(
    route: R,
    intent: K,
    listener: (state: ActionStatus<ActionResultOf<R, K>, ActionFailureOf<R, K>>) => void,
  ) => void
  /** A route's address in the app this view is mounted in, from its params and
   * `{ search }`, typed by the route: `props.href(project, { id })`. The route may be
   * any feature's, imported without the app; one the app does not mount throws
   * `RouteNotMounted`, as an address a schema refuses throws its `HrefError`. Its type
   * checks the route's params and search but not that the app mounts it: the app is
   * declared from the pages whose views hold this, so naming the app's routes here would
   * make the app's type refer to itself. `app.href` checks both. */
  readonly href: HrefBuilder<AnyRoute, string>
  /** Calls `listener` now and whenever another page is drawn under this view: how a
   * layout knows which of its children is on screen, to mark its tab, say. */
  readonly onPage: (listener: (page: PageInfo) => void) => void
  /** Calls `listener` just before another page is drawn while this view is on screen,
   * with the page that comes: the document is still as the reader left it. What a view
   * does to remember what the next screen goes on from (where things are, what has the
   * focus), whatever started the navigation: a link, Back, the app. Not called now. */
  readonly beforePage: (listener: (next: PageInfo) => void) => void
  /** Re-read a mounted resource without reloading its route or sibling resources. */
  readonly retryResource: <Args>(
    query: Pick<Source<Args, unknown, unknown, never>, "keyOfEffect">,
    args: NoInfer<Args>,
  ) => void
  /** The services this view is drawn with: the app's, for a view of a state that has no
   * level (a route still loading, one that failed, an address no route has); its
   * level's, for a ready view (`ViewData.services`). For a renderer, which hands a
   * component what it declared it uses: nothing can be read off it by its type. */
  readonly services: Context.Context<never>
  /** Calls `listener` now, with what a service's ref holds, and again with each new
   * value, for as long as the view, or the element ref receiving these tools, is on
   * screen: what a view does by hand when another part of the screen changes a
   * service (`dialog.showModal()`, a focus, a canvas drawn again). A value equal to
   * the one before is not told twice. It draws nothing again: what the page shows of
   * a value is in its template. */
  readonly follow: <A>(
    ref: SubscriptionRef.SubscriptionRef<A>,
    listener: (value: A) => void,
    options?: FollowOptions,
  ) => void
  /** Runs an Effect a view starts (a click that changes a service of its level), for
   * as long as the view, or the element ref receiving these tools, is on screen: it is
   * interrupted when that goes. Its failures are handled before it is handed over:
   * one with an error left does not compile. A defect is logged. */
  readonly run: (effect: Effect.Effect<unknown>) => void
  /** The store, for a change the app makes: every screen showing the key is
   * drawn with it, and Back finds it. */
  readonly store: {
    /** Typed by the key: a view's own is `dataKey`, another route's `route.cacheKey`. */
    readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => void
    readonly invalidate: (key: string) => void
  }
}

/** Which page is drawn under a layout.
 *
 * @since 0.1.0
 * @category Views
 */
export const PageInfo = /*#__PURE__*/ Schema.Struct({
  routeId: /*#__PURE__*/ Schema.NullOr(RouteId),
  href: Schema.String,
  /** Its params, decoded with its route's schema: none, for an address no route has
   * or one whose params do not decode. */
  params: Values,
})
export type PageInfo = typeof PageInfo.Type

/** The page a screen shows, as the views around it are told of it. */
export const pageInfoOf = (screen: {
  readonly routeId: RouteId | null
  readonly href: string
  readonly params?: Values
}): PageInfo => ({ routeId: screen.routeId, href: screen.href, params: screen.params ?? {} })

/**
 * The params of the page under a layout, when it is `route`'s, typed by it:
 *
 * ```ts
 * Page.template(scene, (page, ui) =>
 *   Option.match(Page.paramsOf(page.under, product), {
 *     onNone: () => ui.el("div", {}),
 *     onSome: ({ slug }) => Backdrop(ui, { slug }),
 *   }))
 * ```
 *
 * None when another route's page is under it.
 *
 * @since 0.1.0
 * @category Views
 */
export const paramsOf = <P extends Schema.Top>(
  under: PageInfo,
  route: { readonly id: string; readonly params: P },
): Option.Option<P["Type"]> =>
  Option.filter(Option.liftPredicate(under.params, Schema.is(route.params)), () => under.routeId === route.id)

/** Sends a form again as it was sent. A function, which a schema can only tell is one. */
const Retry = /*#__PURE__*/ Schema.declare((value): value is () => void => Predicate.isFunction(value))

// A DOM submitter can send actions from different contracts.
const submitted = ActionStatus(Schema.Unknown, Schema.Unknown)

/**
 * How the action sent by one element goes: what `ActionStatus` says, and, when the
 * action refused it (`Refused`: its own error, which may pass, as an unavailable
 * service does) or it failed (`Failed`), `retry`, which sends the form again with the
 * same button. An `Invalid` one would only be refused again: its fields must change.
 *
 * @since 0.1.0
 * @category Forms
 */
export const SubmitStatus = /*#__PURE__*/ Schema.Union([
  submitted.cases.Idle,
  submitted.cases.Pending,
  submitted.cases.Succeeded,
  submitted.cases.Invalid,
  /*#__PURE__*/ Schema.TaggedStruct("Refused", { ...submitted.cases.Refused.fields, retry: Retry }),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", { ...submitted.cases.Failed.fields, retry: Retry }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type SubmitStatus = typeof SubmitStatus.Type

/** The host a view's props are for, and so the node it returns: none said, nothing known. */
type HostOf<P> = NonNullable<(P & ViewTools)["~host"]>
/** The node a view of its own code returns, by the host its props are for.
 *
 * @since 0.1.0
 * @category Ports
 */
export type NodeOf<P> = HostOf<P>["node"]
/** The element an element ref is, by the host its props are for.
 *
 * @since 0.1.0
 * @category Ports
 */
export type ElementOf<P> = HostOf<P>["element"]

/** A route's own input to its `ready` view. Invariant in each of its types: only
 * invariance keeps a view from asking for more than its route gives it, whether it is
 * written in the table or passed by name. */
export interface ViewData<in out Params, in out Data, in out Res, in out Search = {}> {
  /** The identity of this mounted level, including when drawing a layout. */
  readonly routeId: RouteId
  /** The store key for `data` (the route's `key`), typed by it. */
  readonly dataKey: CacheKey<Data>
  readonly params: Params
  /** The query, decoded with the route's `search` schema. */
  readonly search: Search
  readonly data: Data
  readonly resources: Res
  /** The app's services and the Layers provided by this level and its ancestors.
   * For a renderer,
   * which hands a component what it declared it uses (`View.component`): their types
   * are the component's to say, so nothing can be read off this one by its type. They
   * last as long as the view is on screen. */
  readonly services: Context.Context<never>
  /** The page on screen under this view: a layout's child, a page's own self. What a
   * layout draws of its child (which tab is on, whose backdrop) is read here, and a
   * template is described again when another page is drawn under it. A view of its own
   * code is given the one it was mounted with, and each one after through `onPage`. */
  readonly under: PageInfo
  /** Called when the same screen changes in place: a resource arrived, the data was
   * loaded again or changed, or only its query changed (`?open=notes`), which keeps
   * the screen, its focus and its scroll, even when its data is read from that query.
   * `url` is the screen's address by then, and `dataKey` the store key of its data then. */
  readonly onUpdate: (
    listener: (next: {
      readonly data: Data
      readonly dataKey: CacheKey<Data>
      readonly resources: Res
      readonly search: Search
      readonly url: URL
    }) => void,
  ) => void
}

/** What a `ready` view is given: a host's tools, with its route's input. */
export type ViewProps<Params, Data, Res, Search = {}, T extends ViewTools = ViewTools> = T &
  ViewData<Params, Data, Res, Search>

/** Why a route failed, as its `error` view is told. */
export interface ErrorData<out E> {
  /** `ViewUnavailable` only reaches the app's own `errorView`: a route's view that
   * could not be loaded is drawn by it. */
  readonly error: LoadError<E> | InvalidRouteParams | InvalidSearch | ViewUnavailable
  /** Loads the page again; none when trying again cannot help (a bad URL). */
  readonly retry: Option.Option<() => void>
}

/** What an `error` view is given: a host's tools, with why its route failed. */
export type ErrorViewProps<E, T extends ViewTools = ViewTools> = T & ErrorData<E>

// What a view is ----------------------------------------------------------------

/** A function that draws a view by itself, returning its host's node: what an app
 * writes for an imperative view.
 *
 * @since 0.1.0
 * @category Views
 */
export type Draw<Props> = (props: Props) => NodeOf<Props>

/** Which renderer describes a view: the family's own name (`@adeptus/core/template`).
 *
 * @since 0.1.0
 * @category Views
 */
export const RendererFamily = /*#__PURE__*/ Schema.NonEmptyString.pipe(/*#__PURE__*/ Schema.brand("RendererFamily"))
export type RendererFamily = typeof RendererFamily.Type

/** A view whose own code draws its DOM.
 *
 * @since 0.1.0
 * @category Views
 */
export interface DomView<in Props> {
  readonly _tag: "DomView"
  readonly draw: Draw<Props>
}

/** A view a renderer draws from what `describe` says of the route's input: a template,
 * a component of another library. Only the renderer of its family can draw it.
 *
 * @since 0.1.0
 * @category Views
 */
export interface DescribedView<in Props, out Description = unknown, out Needs = unknown, out ClientNeeds = unknown> {
  readonly _tag: "DescribedView"
  readonly family: RendererFamily
  readonly describe: (page: Props) => Description
  /** Types only: the services its components use (client and server), which the layouts
   * above its route, or else the app, provide (`WebRouter.define`). */
  readonly "~needs"?: () => Needs
  /** Types only: browser-only services its refs use (client only), which the layouts
   * above its route, or else the client app, provide (`WebRouter.layer` / `start`). */
  readonly "~clientNeeds"?: () => ClientNeeds
}

/** The props available when describing a view on either platform.
 *
 * @since 0.1.0
 * @category Views
 */
export type ServerProps<Props> = { readonly [K in keyof Props as K extends ServerViewField ? K : never]: Props[K] }

/**
 * A view of a route, told apart by its tag, never by what is attached to a function:
 * the renderer draws a `DomView` by calling it, and a `DescribedView` of its own family
 * from its description. What the app gives as a bare function is a `DomView`.
 *
 * @since 0.1.0
 * @category Views
 */
export type View<Props> = DomView<Props> | DescribedView<ServerProps<Props>>

/** A renderer family: `view` makes its views, and `owns` tells them from others' by
 * membership, which proves their description's type. The name describes the family in
 * diagnostics.
 *
 * @since 0.1.0
 * @category Views
 */
export const viewFamily = <Description>(family: RendererFamily) => {
  const members = new WeakSet<object>()
  return {
    /** `Needs` and `ClientNeeds` are the family's to say: none, unless its views say which services they use. */
    view<Props, Needs = never, ClientNeeds = never>(
      draw: (input: Props) => Description,
    ): DescribedView<Props, Description, Needs, ClientNeeds> {
      const view: DescribedView<Props, Description, Needs, ClientNeeds> = Object.freeze({
        _tag: "DescribedView",
        family,
        describe: draw,
      })
      members.add(view)
      return view
    },
    owns<Props>(view: DomView<never> | DescribedView<Props>): view is DescribedView<Props, Description> {
      return view._tag === "DescribedView" && members.has(view)
    },
  }
}

/** A view as the app gives it: a bare function is its own DOM code.
 *
 * @since 0.1.0
 * @category Views
 */
export const viewOf = <Props>(given: View<Props> | Draw<Props>): View<Props> =>
  Match.value(given).pipe(
    Match.when(Predicate.isFunction, (draw): View<Props> => ({ _tag: "DomView", draw })),
    Match.orElse((view) => view),
  )

/** What a route's `ready` view is given. */
export type ReadyProps<R extends AnyRoute, T extends ViewTools = ViewTools> = ViewProps<
  ParamsOf<R>,
  DataOf<R>,
  ResourcesOf<R>,
  SearchOf<R>,
  T
>
/** What its `loading` and `frame` views are given: its params and query, before any data. */
export type FrameProps<R extends AnyRoute, T extends ViewTools = ViewTools> = T & {
  readonly params: ParamsOf<R>
  readonly search: SearchOf<R>
}

/** What any route's `ready` view is given, as the outlet hands it: the router's state
 * holds every route's data and resources as `unknown`, its params and query as `Values`. */
export type AnyReadyProps<T extends ViewTools = ViewTools> = ViewProps<Values, unknown, unknown, Values, T>
/** What any route's `loading` and `frame` views are given. */
export type AnyFrameProps<T extends ViewTools = ViewTools> = T & { readonly params: Values; readonly search: Values }

/** A function, which a schema can only say is one: its type says the rest. */
const Fn = <F>() => Schema.declare((value): value is F => Predicate.isFunction(value))

/** What every view drawn before a document exists is given. */
const common = {
  url: Schema.URL,
  href: /*#__PURE__*/ Fn<ViewTools["href"]>(),
  /** The app's services; a ready view's are its level's. */
  services: /*#__PURE__*/ Schema.declare((value): value is Context.Context<never> => Context.isContext(value)),
}

/**
 * A route's input as a server's render hands it to a view, by what is drawn: a ready
 * page or layout, a frame or a loading view, an error view, or the app's not-found
 * view. Each page gives these fields its route's types; here they are any route's.
 *
 * @since 0.1.0
 * @category Server
 */
export const ServerViewInput = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Ready", {
    ...common,
    params: Schema.Unknown,
    search: Schema.Unknown,
    data: Schema.Unknown,
    routeId: RouteId,
    dataKey: Schema.Unknown,
    resources: Schema.Unknown,
    under: PageInfo,
  }),
  /*#__PURE__*/ Schema.TaggedStruct("Frame", { ...common, params: Schema.Unknown, search: Schema.Unknown }),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", {
    ...common,
    error: Schema.Unknown,
    retry: /*#__PURE__*/ Schema.Option(Fn<() => void>()),
  }),
  /*#__PURE__*/ Schema.TaggedStruct("NotFound", { ...common, error: Schema.Unknown }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type ServerViewInput = typeof ServerViewInput.Type

/** Every field some kind of server input carries: what a renderer's description may read.
 *
 * @since 0.1.0
 * @category Server
 */
export type ServerViewField = ServerViewInput extends infer Input
  ? Input extends unknown
    ? keyof Input
    : never
  : never

/** Where a view is written in a server's render.
 *
 * @since 0.1.0
 * @category Server
 */
export const ServerViewTarget = /*#__PURE__*/ Schema.Struct({
  /** This HTTP render. */
  render: RenderId,
  /** This layout, frame, or page within the render. */
  scope: ViewScope,
  /** Already written HTML for the outlet or the frame's slot, if the view holds one. */
  slots: /*#__PURE__*/ Schema.Struct({
    outlet: /*#__PURE__*/ Schema.Option(Schema.String),
    frame: /*#__PURE__*/ Schema.Option(Schema.String),
  }),
})
export type ServerViewTarget = typeof ServerViewTarget.Type
