import type { Effect, Option } from "effect"
import type { ViewUnavailable } from "../../core/errors"
import type { AnyRoute, IdOf, ErrorOf } from "../../core/route/Route"
import type {
  AnyFrameProps,
  AnyReadyProps,
  DescribedView,
  DomView,
  Draw,
  ErrorViewProps,
  FrameProps,
  ReadyProps,
  ServerProps,
  View,
  ViewTools,
} from "../../renderer/view/View"
import type { AnyHeadSpec } from "../page/Head"
import type { Motion, MotionInput } from "../page/Motion"

/** What a view is belongs to the renderer (`renderer/view/View`); the screen adds how a
 * route's views are given (a table, lazy modules) and how they come in and go out. */

// Views whose code loads when it is needed -------------------------------------

/** A view whose module is loaded when a screen needs it: made with `Page.lazy`.
 *
 * @since 0.1.0
 * @category Views
 */
export interface Lazy<V> {
  readonly _tag: "LazyView"
  readonly load: () => Promise<V>
}

/** A view given at once (a bare function, or a tagged view), or one to load first. */
/** A view as a page gives it: at once or lazily. `Needs` is what a described view's
 * components may use: any, unless said (a page's own types say none: `Page.Input`).
 *
 * @since 0.1.0
 * @category Views
 */
export type ViewInput<Props, Needs = unknown, ClientNeeds = unknown> =
  | Given<Props, Needs, ClientNeeds>
  | Draw<Props>
  | Lazy<Given<Props, Needs, ClientNeeds> | Draw<Props>>
/** A view given at once: of its own DOM code, or described, with what its components and refs use. */
export type Given<Props, Needs = unknown, ClientNeeds = unknown> =
  | DomView<Props>
  | DescribedView<ServerProps<Props>, unknown, Needs, ClientNeeds>

/** Marks a view to load when its route is about to be drawn, in a module of its own:
 * `Page.lazy(() => import("./activity.page").then((m) => m.activityView))`.
 *
 * @since 0.1.0
 * @category Views
 */
export const lazy = <V>(load: () => Promise<V>): Lazy<V> => ({ _tag: "LazyView", load })

/** One view of a route, as the outlet reads it: there now, or not yet.
 *
 * @since 0.1.0
 * @category Views
 */
export interface Slot<Props> {
  /** The view, if it is here: a lazy one once its module has loaded. */
  readonly now: () => Option.Option<View<Props>>
  /** Loads it, once: what loaded is kept, what failed is asked again next time. */
  readonly load: Effect.Effect<View<Props>, ViewUnavailable>
}

/** A route's views as the outlet draws them: for any route, so with the props any
 * route's view is given. */
export interface AnyRouteView<T extends ViewTools = ViewTools> {
  readonly ready: ViewInput<AnyReadyProps<T>>
  readonly loading?: ViewInput<AnyFrameProps<T>> | undefined
  readonly error?: ViewInput<ErrorViewProps<unknown, T>> | undefined
  readonly frame?: ViewInput<AnyFrameProps<T>> | undefined
}
export interface AnyRouteViews<T extends ViewTools = ViewTools> {
  readonly view: AnyRouteView<T>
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
export interface RouteView<
  R extends AnyRoute,
  T extends ViewTools = ViewTools,
  Needs = unknown,
  ClientNeeds = unknown,
> {
  readonly ready: ViewInput<ReadyProps<R, T>, Needs, ClientNeeds>
  // Drawn before the route has loaded, or once it failed: in no level. What a view of
  // these states uses is the app's to provide, whatever the layouts above provide.
  readonly loading?: ViewInput<FrameProps<R, T>, Needs, ClientNeeds>
  readonly error?: ViewInput<ErrorViewProps<ErrorOf<R>, T>, Needs, ClientNeeds>
  readonly frame?: ViewInput<FrameProps<R, T>, Needs, ClientNeeds>
}

/** How one route is drawn, and how its screen comes in and goes out. */
export interface RouteViews<R extends AnyRoute, T extends ViewTools = ViewTools> {
  readonly view: RouteView<R, T>
  /** View Transition types: the enter motion of the screen reached, with the exit
   * motion of the one left. */
  readonly enter?: MotionInput
  readonly exit?: MotionInput
}

/** One entry per route of the tree, layouts included, by the route's id. */
export type ViewsTable<Rt extends AnyRoute, T extends ViewTools = ViewTools> = {
  readonly [R in Rt as IdOf<R>]: RouteViews<R, T>
}

/** Loaded slots share the lifetime of one mounted table. */
export interface DrawnSlots<Ready, Frame, Failure> {
  readonly ready: Slot<Ready>
  readonly loading: Option.Option<Slot<Frame>>
  readonly error: Option.Option<Slot<Failure>>
  readonly frame: Option.Option<Slot<Frame>>
  readonly head: Option.Option<AnyHeadSpec>
  readonly enter: Option.Option<Motion>
  readonly exit: Option.Option<Motion>
}

/** The internal renderer has established which descriptor supplied the screen. */
export type DrawnRoute<T extends ViewTools = ViewTools> = DrawnSlots<
  AnyReadyProps<T>,
  AnyFrameProps<T>,
  ErrorViewProps<unknown, T>
>
