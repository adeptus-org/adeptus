import type { ServerViewField } from "../renderer/ViewRenderer"
import type { Effect, Option } from "effect"
import { Match, Predicate, Schema } from "effect"
import type { Source } from "../core/Query"
import type { CacheKey } from "../core/Store"
import type { InvalidRouteParams, InvalidSearch, LoadError, ViewUnavailable } from "../core/errors"
import { RouteId } from "../core/Ids"
import { ActionStatus } from "../core/Route"
import type { Values } from "../core/Route"
import type {
  AnyRoute,
  DataOf,
  HrefBuilder,
  ErrorOf,
  LinkStatus,
  ParamsOf,
  ResourcesOf,
  SearchOf,
} from "../core/Route"
import type { Motion, MotionInput } from "./Motion"
import { described, dom } from "./ViewFunctions"

export { described, dom }

/** How a view follows a link's state, besides its address. */
export interface LinkStateOptions {
  /** Tells apart two links to one address: the link's own `data-router-link`. */
  readonly key?: string
  /** Stops following before the view goes: when what shows the link does (a row
   * taken out of a list that stays). */
  readonly until?: AbortSignal
}

/** Internal to the web renderer. An element ref can disappear while its page stays mounted. */
export const withLifetime = Symbol("ViewTools.withLifetime")

/** What every view is given besides its own data. */
export interface ViewTools {
  readonly [withLifetime]?: (signal: AbortSignal) => ViewTools
  readonly url: URL
  /** Aborted when this view, or the element ref receiving these tools, is unmounted. */
  readonly signal: AbortSignal
  /** The browser document used for imperative views and element refs. */
  readonly document: Document
  /** Calls `listener` now and whenever the state of a link changes, for as long
   * as the view is on screen. */
  readonly linkState: (href: string, listener: (state: LinkStatus) => void, options?: LinkStateOptions) => void
  /** `history: "replace"` takes the current entry's place: what a page's own state in
   * its query (`?open=notes`) wants, so Back does not walk through every change. */
  readonly navigate: (href: string, options?: { readonly key?: string; readonly history?: "push" | "replace" }) => void
  /** Calls `listener` now and whenever the latest run of an intent on this page
   * changes, whatever sent it: pending while it runs (with what was sent), its error
   * if it failed. For what one button shows, `submitState`: with two buttons of one
   * intent, this speaks for both. */
  readonly actionState: (intent: string, listener: (state: ActionStatus) => void) => void
  /** Calls `listener` now and whenever the action sent by this element (a button,
   * or a form submitted with no button) changes: `Pending`, or `Failed` with what to
   * tell and `retry`, which sends the form again with the same button. The element says
   * so by itself too, in `aria-busy` and `data-router-action`. */
  readonly submitState: (element: Element, listener: (state: SubmitStatus) => void) => void
  /** A route's address in the app this view is mounted in, from its params and
   * `{ search }`, typed by the route: `props.href(project, { id })`. The route may be
   * any feature's, imported without the app; one the app does not mount throws
   * `RouteNotMounted`, as an address a schema refuses throws its `HrefError`. */
  readonly href: HrefBuilder<AnyRoute, string>
  /** Calls `listener` now and whenever another page is drawn under this view: how a
   * layout knows which of its children is on screen, to mark its tab, say. */
  readonly onPage: (listener: (page: PageInfo) => void) => void
  /** Re-read a mounted resource without reloading its route or sibling resources. */
  readonly retryResource: <Args>(query: Pick<Source<Args, unknown, unknown, never>, "keyOfEffect">, args: NoInfer<Args>) => void
  /** The store, for a change the app makes: every screen showing the key is
   * drawn with it, and Back finds it. */
  readonly store: {
    /** Typed by the key: a view's own is `dataKey`, another route's `route.cacheKey`. */
    readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => void
    readonly invalidate: (key: string) => void
  }
}

/** Which page is drawn under a layout. */
export const PageInfo = Schema.Struct({
  routeId: Schema.NullOr(RouteId),
  href: Schema.String,
})
export type PageInfo = typeof PageInfo.Type

/** Sends a form again as it was sent. A function, which a schema can only tell is one. */
const Retry = Schema.declare((value): value is () => void => typeof value === "function")

/**
 * How the action sent by one element goes: what `ActionStatus` says, and, when it
 * failed, `retry`, which sends the form again with the same button. Only a failed
 * one has it, so a view that offers to try again needs no null to check.
 */
export const SubmitStatus = Schema.Union([
  ActionStatus.cases.Idle,
  ActionStatus.cases.Pending,
  Schema.TaggedStruct("Failed", { message: ActionStatus.cases.Failed.fields.message, retry: Retry }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type SubmitStatus = typeof SubmitStatus.Type

/** Invariant in each of its types: only invariance keeps a view from asking for
 * more than its route gives it, whether it is written in the table or passed by
 * name. */
export interface ViewProps<in out Params, in out Data, in out Res, in out Search = {}> extends ViewTools {
  /** The store key for `data` (the route's `key`), typed by it. */
  readonly dataKey: CacheKey<Data>
  readonly params: Params
  /** The query, decoded with the route's `search` schema. */
  readonly search: Search
  readonly data: Data
  readonly resources: Res
  /** Called when the same screen changes in place: a resource arrived, the data was
   * loaded again or changed, or only its query changed (`?open=notes`), which keeps
   * the screen, its focus and its scroll. */
  readonly onUpdate: (listener: (next: { readonly data: Data; readonly resources: Res; readonly search: Search }) => void) => void
}

export interface ErrorViewProps<out E> extends ViewTools {
  /** `ViewUnavailable` only reaches the app's own `errorView`: a route's view that
   * could not be loaded is drawn by it. */
  readonly error: LoadError<E> | InvalidRouteParams | InvalidSearch | ViewUnavailable
  /** Loads the page again; none when trying again cannot help (a bad URL). */
  readonly retry: Option.Option<() => void>
}

// What a view is ----------------------------------------------------------------

/** A function that draws a view's DOM by itself: what an app writes for an imperative view. */
export type Draw<Props> = (props: Props) => Node

/** Which renderer describes a view: the family's own name (`effect-router/template`). */
export const RendererFamily = Schema.NonEmptyString.pipe(Schema.brand("RendererFamily"))
export type RendererFamily = typeof RendererFamily.Type

/** A view whose own code draws its DOM. */
export interface DomView<in Props> {
  readonly _tag: "DomView"
  readonly draw: Draw<Props>
}

/** A view a renderer draws from what `describe` says of the route's input: a template,
 * a component of another library. Only the renderer of its family can draw it. */
export interface DescribedView<in Props, out Description = unknown> {
  readonly _tag: "DescribedView"
  readonly family: RendererFamily
  readonly describe: (page: Props) => Description
}

/** The props available when describing a view on either platform. */
export type ServerProps<Props> = { readonly [K in keyof Props as K extends ServerViewField ? K : never]: Props[K] }

/**
 * A view of a route, told apart by its tag, never by what is attached to a function:
 * the renderer draws a `DomView` by calling it, and a `DescribedView` of its own family
 * from its description. What the app gives as a bare function is a `DomView`.
 */
export type View<Props> = DomView<Props> | DescribedView<ServerProps<Props>>

/** The name describes a family in diagnostics. Membership proves the description's type. */
export const viewFamily = <Description>(family: RendererFamily) => {
  const members = new WeakSet<object>()
  return {
    view<Props>(draw: (input: Props) => Description): DescribedView<Props, Description> {
      const view = Object.freeze(described(family, draw))
      members.add(view)
      return view
    },
    owns<Props>(view: DomView<never> | DescribedView<Props>): view is DescribedView<Props, Description> {
      return view._tag === "DescribedView" && members.has(view)
    },
  }
}

/** A view as the app gives it: a bare function is its own DOM code. */
export const viewOf = <Props>(given: View<Props> | Draw<Props>): View<Props> =>
  Match.value(given).pipe(
    Match.when(Predicate.isFunction, (draw): View<Props> => dom(draw)),
    Match.orElse((view) => view),
  )

// Views whose code loads when it is needed -------------------------------------

/** A view whose module is loaded when a screen needs it: made with `Page.lazy`. */
export interface Lazy<V> {
  readonly _tag: "LazyView"
  readonly load: () => Promise<V>
}

/** A view given at once (a bare function, or a tagged view), or one to load first. */
export type ViewInput<Props> = View<Props> | Draw<Props> | Lazy<View<Props> | Draw<Props>>

/** Marks a view to load when its route is about to be drawn, in a module of its own:
 * `Page.lazy(() => import("./activity.page").then((m) => m.activityView))`. */
export const lazy = <V>(load: () => Promise<V>): Lazy<V> => ({ _tag: "LazyView", load })

/** One view of a route, as the outlet reads it: there now, or not yet. */
export interface Slot<Props> {
  /** The view, if it is here: a lazy one once its module has loaded. */
  readonly now: () => Option.Option<View<Props>>
  /** Loads it, once: what loaded is kept, what failed is asked again next time. */
  readonly load: Effect.Effect<View<Props>, ViewUnavailable>
}

/** What any route's `ready` view is given, as the outlet hands it: the router's state
 * holds every route's data and resources as `unknown`, its params and query as `Values`. */
export type AnyReadyProps = ViewProps<Values, unknown, unknown, Values>
/** What any route's `loading` and `frame` views are given. */
export type AnyFrameProps = ViewTools & { readonly params: Values; readonly search: Values }

/** A route's views as the outlet draws them: for any route, so with the props any
 * route's view is given. */
export interface AnyRouteView {
  readonly ready: ViewInput<AnyReadyProps>
  readonly loading?: ViewInput<AnyFrameProps> | undefined
  readonly error?: ViewInput<ErrorViewProps<unknown>> | undefined
  readonly frame?: ViewInput<AnyFrameProps> | undefined
}
export interface AnyRouteViews {
  readonly view: AnyRouteView
  readonly enter?: MotionInput | undefined
  readonly exit?: MotionInput | undefined
}

// The views of each route -----------------------------------------------------

/**
 * One route's screen, by its state. Each is a view, or a lazy one (`Page.lazy`),
 * whose module is loaded before the route is drawn. Function properties, compared
 * one way only: with `ViewProps` invariant, a view that asks for more than its route
 * gives (a field its loader does not return) is refused.
 *
 * - `ready`: the data has come, typed by the loader.
 * - `loading`: an `immediate` commit waiting for its data, or the first screen of a
 *   document with nothing kept.
 * - `error`: the load failed at the destination (or the address does not decode),
 *   with the route's typed error. A failure kept at the origin never reaches the
 *   screen: it is the link's to show.
 * - `frame`: the route's own frame, drawn with nothing but its params, around
 *   whichever of the three is on screen, and kept while they change (loading to
 *   ready, error to ready on a retry). Its element marked `data-router-slot` holds
 *   the state. A route with children is a layout of another kind: its `ready` holds
 *   the `data-router-outlet` its children are drawn in.
 *
 * `loading` and `error` left out are the app's defaults.
 */
export interface RouteView<R extends AnyRoute> {
  readonly ready: ViewInput<ReadyProps<R>>
  readonly loading?: ViewInput<FrameProps<R>>
  readonly error?: ViewInput<ErrorViewProps<ErrorOf<R>>>
  readonly frame?: ViewInput<FrameProps<R>>
}

/** What a route's `ready` view is given. */
export type ReadyProps<R extends AnyRoute> = ViewProps<ParamsOf<R>, DataOf<R>, ResourcesOf<R>, SearchOf<R>>
/** What its `loading` and `frame` views are given: its params and query, before any data. */
export type FrameProps<R extends AnyRoute> = ViewTools & { readonly params: ParamsOf<R>; readonly search: SearchOf<R> }

/** How one route is drawn on the web, and how its screen comes in and goes out. */
export interface RouteViews<R extends AnyRoute> {
  readonly view: RouteView<R>
  /** View Transition types: the enter motion of the screen reached, with the exit
   * motion of the one left. */
  readonly enter?: MotionInput
  readonly exit?: MotionInput
}

/** One entry per route of the tree, layouts included, by the route's id. */
export type ViewsTable<Rt extends AnyRoute> = { readonly [R in Rt as R["id"]]: RouteViews<R> }

/** Loaded slots share the lifetime of one mounted table. */
export interface DrawnSlots<Ready, Frame, Failure> {
  readonly ready: Slot<Ready>
  readonly loading: Option.Option<Slot<Frame>>
  readonly error: Option.Option<Slot<Failure>>
  readonly frame: Option.Option<Slot<Frame>>
  readonly enter: Option.Option<Motion>
  readonly exit: Option.Option<Motion>
}

/** The internal renderer has established which descriptor supplied the screen. */
export type DrawnRoute = DrawnSlots<AnyReadyProps, AnyFrameProps, ErrorViewProps<unknown>>
export type { Views } from "./ViewRegistry"
