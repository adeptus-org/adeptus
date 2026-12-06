import { Effect, Schema } from "effect"
import type { AnyRoute, ErrorOf, RoutesOf } from "../core/Route"
import { flatten } from "../core/Route"
import { MotionInput } from "./Motion"
import { erase, fromEntries, lazy as lazyView } from "./View"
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
  /** The same views, as the outlet draws them: erased once, by `Page.of`. */
  readonly drawn: AnyRouteView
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
  drawn: erase(spec.views),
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
    const said = [
      this.shared.length ? `con un id que otra ruta del árbol también tiene: ${this.shared.join(", ")}` : null,
      this.missing.length ? `sin página: ${this.missing.join(", ")}` : null,
      this.duplicated.length ? `con más de una página: ${this.duplicated.join(", ")}` : null,
      this.foreign.length ? `páginas de rutas que no están en routes: ${this.foreign.join(", ")}` : null,
    ].filter((part) => part !== null)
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
    const byId = new Map<string, Set<AnyRoute>>()
    for (const route of tree) byId.set(route.id, (byId.get(route.id) ?? new Set()).add(route))
    const shared = [...byId].filter(([, all]) => all.size > 1).map(([id]) => id)
    const seen = new Map<AnyRoute, number>()
    const foreign: Array<string> = []
    for (const page of pages) {
      if (!tree.includes(page.route)) foreign.push(page.route.id)
      else seen.set(page.route, (seen.get(page.route) ?? 0) + 1)
    }
    const missing = tree.filter((route) => !seen.has(route)).map((route) => route.id)
    const duplicated = [...seen].filter(([, count]) => count > 1).map(([route]) => route.id)
    if (missing.length || duplicated.length || foreign.length || shared.length) {
      return Effect.fail(new InvalidPages({ missing, duplicated, foreign, shared }))
    }
    return Effect.succeed(fromEntries<RoutesOf<Rt>>(
      // Each page's views, typed by its route by Page.of, held erased in the registry.
      pages.map((page) => [page.route.id, { view: page.drawn, ...page.transitions }] as const),
    ))
  })
