import type { CacheKey } from "../core/Store"
import type { InvalidRouteParams, LoadError } from "../core/errors"
import type {
  ActionStatus,
  AnyRoute,
  DataOf,
  ErrorOf,
  LinkStatus,
  ParamsOf,
  ResourcesOf,
  VisitTypeOf,
} from "../core/Route"
import { motionOf } from "./Motion"
import type { Motion, MotionInput } from "./Motion"

/** What every view is given besides its own data. */
export interface ViewTools {
  readonly url: URL
  /** Calls `listener` now and whenever the state of a link changes, for as long
   * as the view is on screen. `key` tells apart two links to one address. */
  readonly linkState: (href: string, key: string | undefined, listener: (state: LinkStatus) => void) => void
  readonly navigate: (href: string, options?: { readonly key?: string }) => void
  /** Calls `listener` now and whenever the state of one of this page's actions
   * changes: pending while it runs (with what was sent), its error if it failed. */
  readonly actionState: (intent: string, listener: (state: ActionStatus) => void) => void
  /** Calls `listener` now and whenever another page is drawn under this view: how a
   * layout knows which of its children is on screen, to mark its tab, say. */
  readonly onPage: (listener: (page: { readonly routeId: string | null; readonly href: string }) => void) => void
  /** The store, for a change the app makes: every screen showing the key is
   * drawn with it, and Back finds it. */
  readonly store: {
    /** Typed by the key: a view's own is `dataKey`, another route's `route.cacheKey`. */
    readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => void
    readonly invalidate: (key: string) => void
  }
}

/** Invariant in each of its types: only invariance keeps a view from asking for
 * more than its route gives it, whether it is written in the table or passed by
 * name. */
export interface ViewProps<in out Params, in out Data, Res, in out Visit> extends ViewTools {
  /** The store key for `data` (the route's `key`), typed by it. */
  readonly dataKey: CacheKey<Data>
  readonly params: Params
  readonly data: Data
  readonly resources: Res
  readonly visit: Visit | null
  readonly setVisit: (visit: Visit) => void
  /** Called when the same visit changes: a resource arrived, the data was
   * loaded again behind a stale copy, or the visit was written. */
  readonly onUpdate: (listener: (next: { readonly data: Data; readonly resources: Res; readonly visit: Visit | null }) => void) => void
}

export interface ErrorViewProps<in out E> extends ViewTools {
  readonly error: LoadError<E> | InvalidRouteParams
  /** Loads the page again; null when trying again cannot help (a bad URL). */
  readonly retry: (() => void) | null
}

export type View<Props> = (props: Props) => Node

// The views of each route -----------------------------------------------------

/** How one route is drawn on the web. Function properties, compared one way only:
 * with `ViewProps` invariant, a view that asks for more than its route gives (a
 * field its loader does not return) is refused. */
export interface RouteViews<R extends AnyRoute> {
  readonly view: (props: ViewProps<ParamsOf<R>, DataOf<R>, ResourcesOf<R>, VisitTypeOf<R>>) => Node
  readonly errorView?: (props: ErrorViewProps<ErrorOf<R>>) => Node
  /** Drawn while an `immediate` commit waits for its data. */
  readonly loadingView?: (props: ViewTools & { readonly params: ParamsOf<R> }) => Node
  /** How its screen comes in and goes out, as View Transition types. */
  readonly enter?: MotionInput
  readonly exit?: MotionInput
}

/** One entry per route of the tree, layouts included, by the route's id. */
export type ViewsTable<Rt extends AnyRoute> = { readonly [R in Rt as R["id"]]: RouteViews<R> }

/** The table as the outlet and the transitions read it, by route id. */
export interface Views<Rt extends AnyRoute> {
  readonly "~routes"?: Rt
  readonly of: (routeId: string | null) => DrawnRoute | undefined
}

export interface DrawnRoute {
  readonly view: View<any>
  readonly errorView: View<any> | undefined
  readonly loadingView: View<any> | undefined
  readonly enter: Motion | undefined
  readonly exit: Motion | undefined
}

/**
 * How the routes are drawn on the web: a view for each, by its id, typed by the
 * route. The routes themselves only say what an address is and what it loads.
 *
 * ```ts
 * const views = Views.make<AppRoute>({
 *   project: { view: projectView, errorView: projectErrorView, enter: Motion.fadeIn() },
 *   ...
 * })
 * ```
 */
export const make = <Rt extends AnyRoute>(table: ViewsTable<Rt>): Views<Rt> => {
  const byId = new Map<string, DrawnRoute>()
  for (const [id, entry] of Object.entries(table as Record<string, RouteViews<AnyRoute>>)) {
    byId.set(id, {
      view: entry.view as View<any>,
      errorView: entry.errorView as View<any> | undefined,
      loadingView: entry.loadingView as View<any> | undefined,
      enter: motionOf(entry.enter),
      exit: motionOf(entry.exit),
    })
  }
  return { of: (routeId) => routeId === null ? undefined : byId.get(routeId) }
}
