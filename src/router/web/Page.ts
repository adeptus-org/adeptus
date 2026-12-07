import { Array as Arr, Boolean as Bool, Effect, Schema } from "effect"
import type { AnyRoute, ErrorOf, RoutesOf } from "../core/Route"
import { flatten } from "../core/Route"
import type { RouteId } from "../core/Ids"
import { unsafeCoerce } from "../core/coerce"
import { MotionInput } from "./Motion"
import { fromEntries, lazy as lazyView } from "./View"
import type { AnyRouteView, ErrorViewProps, FrameProps, Lazy as LazyOf, ReadyProps, RouteView, ViewInput, Views } from "./View"

/**
 * A page: how one route is drawn on the web, by its state, and how its screen comes
 * in and goes out. The route says what an address is and what it loads; the page,
 * what it looks like. Every view's props come from the route, written inline or apart
 * (`Page.View<typeof project, "ready">`).
 *
 * ```ts
 * export const pages = [
 *   Page.of(project, {
 *     views: { frame: projectFrame, ready: projectView, loading: projectSkeleton, error: projectError },
 *     transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
 *   }),
 *   Page.of(activity, { views: { ready: Page.lazy(() => import("./activity.page").then((m) => m.activityView)) } }),
 * ]
 * ```
 */
/** What every page is, whatever its route: its views erased, as the registry of a
 * tree of routes of different types holds them. A page of one route is a `Page<R>`. */
export interface Any {
  readonly _tag: "Page"
  readonly route: AnyRoute
  readonly views: unknown
  readonly transitions: Transitions
}

/** A page of a route, its views typed by it: another route's views do not fit. */
export interface Page<R extends AnyRoute> extends Any {
  readonly route: R
  readonly views: RouteView<R>
}

export const Transitions = Schema.Struct({
  /** How its screen comes in: a `Motion`, or a View Transition type of the app's own. */
  enter: Schema.optional(MotionInput),
  /** How it goes out, together with the enter of the screen that takes its place. */
  exit: Schema.optional(MotionInput),
})
export type Transitions = typeof Transitions.Type

export interface Spec<R extends AnyRoute> {
  /** Its screen by state: `ready` with the loader's data; `loading`, `error` and the
   * `frame` around them are optional. Each can be `Page.lazy(() => import(…))`. */
  readonly views: RouteView<R>
  readonly transitions?: Transitions
}

/** The page of a route. Its views are typed by the route, also when written inline. */
export const of = <R extends AnyRoute>(route: R, spec: Spec<NoInfer<R>>): Page<R> => ({
  _tag: "Page",
  route,
  views: spec.views,
  transitions: spec.transitions ?? {},
})

/** A view whose module loads when its route is about to be drawn, beside its data:
 * `Page.lazy(() => import("./activity.page").then((m) => m.activityView))`. The
 * module is loaded once and kept; one that fails is asked again on the next try. */
export const lazy: <V>(load: () => Promise<V>) => LazyOf<V> = lazyView

export type Lazy<V> = LazyOf<V>

/** The states a page draws. */
export const State = Schema.Literals(["ready", "loading", "error", "frame"])
export type State = typeof State.Type

/** What a page's view of that state is given, for a view written apart. */
export type Props<R extends AnyRoute, S extends State> = S extends "ready" ? ReadyProps<R>
  : S extends "error" ? ErrorViewProps<ErrorOf<R>>
  : FrameProps<R>

/** A page's view of that state, written apart: `const projectView: Page.View<typeof project, "ready"> = (props) => …`. */
export type View<R extends AnyRoute, S extends State = "ready"> = (props: Props<R, S>) => Node

/** A page's view of that state, given at once or lazily. */
export type Input<R extends AnyRoute, S extends State = "ready"> = ViewInput<Props<R, S>>

// Every route has its page ----------------------------------------------------

type PageRoute<P> = P extends Page<infer R> ? R : never

/** Whether the pages are those of the routes: unknown when every route of the tree
 * (layouts, their children and grandchildren) has a page and no page is for a route
 * outside it; otherwise an object naming what is wrong, which the array cannot be. */
export type Coverage<Rt extends AnyRoute, P> = [Exclude<RoutesOf<Rt>["id"], PageRoute<P>["id"]>] extends [never]
  ? [Exclude<PageRoute<P>["id"], RoutesOf<Rt>["id"]>] extends [never] ? unknown
  : { readonly "pages of routes that are not in `routes`": Exclude<PageRoute<P>["id"], RoutesOf<Rt>["id"]> }
  : { readonly "routes with no page": Exclude<RoutesOf<Rt>["id"], PageRoute<P>["id"]> }

/** The pages given are not one for each route of the tree. */
export class InvalidPages extends Schema.TaggedError<InvalidPages>()("InvalidPages", {
  /** Routes of the tree with no page. */
  missing: Schema.Array(Schema.String),
  /** Routes with more than one page. */
  duplicated: Schema.Array(Schema.String),
  /** Pages of a route that is not in the tree (another route with the same id among them). */
  foreign: Schema.Array(Schema.String),
  /** Ids that more than one route of the tree has: an id names one route only. */
  shared: Schema.Array(Schema.String),
}) {
  override get message() {
    // Each thing that is wrong, said only if some route has it.
    const said = [
      { what: "con un id que otra ruta del árbol también tiene", ids: this.shared },
      { what: "sin página", ids: this.missing },
      { what: "con más de una página", ids: this.duplicated },
      { what: "páginas de rutas que no están en routes", ids: this.foreign },
    ].filter(({ ids }) => ids.length > 0).map(({ what, ids }) => `${what}: ${ids.join(", ")}`)
    return `Las páginas no son una por ruta. Rutas ${said.join("; ")}.`
  }
}

/**
 * The table the outlet and the transitions read, from the pages: one for each route of
 * the tree, its layouts and their children included, by the route itself and not only
 * its id. The types say so already; this says it of what they cannot see.
 */
export const table = <Rt extends AnyRoute>(
  routes: ReadonlyArray<Rt>,
  pages: ReadonlyArray<Any>,
): Effect.Effect<Views<RoutesOf<Rt>>, InvalidPages> =>
  Effect.suspend(() => {
    const tree = flatten(routes)
    // An id is what the router's state and the pages are keyed by: one route each.
    const routesOf = (id: RouteId) => tree.filter((route) => route.id === id)
    const pagesOf = (route: AnyRoute) => pages.filter((page) => page.route === route)
    const ids = (routes: ReadonlyArray<AnyRoute>): ReadonlyArray<RouteId> => Arr.dedupe(routes.map((route) => route.id))
    const found = {
      shared: ids(tree.filter((route) => routesOf(route.id).length > 1)),
      foreign: pages.map((page) => page.route).filter((route) => !tree.includes(route)).map((route) => route.id),
      missing: ids(tree.filter((route) => pagesOf(route).length === 0)),
      duplicated: ids(tree.filter((route) => pagesOf(route).length > 1)),
    }
    return Bool.match(Object.values(found).every((wrong) => wrong.length === 0), {
      onFalse: () => Effect.fail(new InvalidPages(found)),
      onTrue: () =>
        Effect.succeed(fromEntries<RoutesOf<Rt>>(
          // Each page's views, typed by its route by Page.of, held erased in the registry.
          pages.map((page) => [page.route.id, { view: unsafeCoerce<AnyRouteView>(page.views), ...page.transitions }] as const),
        )),
    })
  })
