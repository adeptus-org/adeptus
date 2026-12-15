import { Schema } from "effect"
import type { AnyRoute, IdOf, ErrorOf } from "../../core/route/Route"
import { DocumentHead, head, HeadAttr, HeadTag } from "./Head"
import type { DocumentHeadInput, HeadPage, HeadSpec, HeadTagInput } from "./Head"
import { MotionInput } from "./Motion"
import { lazy as lazyView } from "../view/View"
import type { Draw, ErrorViewProps, FrameProps, ReadyProps, ViewTools } from "../../renderer/view/View"
import type { Lazy as LazyOf, RouteView, ViewInput } from "../view/View"

export { DocumentHead, head, HeadAttr, HeadTag }
export type { DocumentHeadInput, HeadPage, HeadSpec, HeadTagInput }

/**
 * A page: how one route is drawn on the web, by its state, and how its screen comes
 * in and goes out. The route says what an address is and what it loads; the page,
 * what it looks like. The pages are declared in one place, the app's
 * `WebRouter.define`, one for each route of the tree by its id; every view's props
 * come from its route, written inline there or apart (`Page.View<typeof project>`).
 *
 * ```ts
 * // AppRouter: the app's `Router.Service`, over a `Route.tree` holding catalog and project.
 * export const app = WebRouter.define({
 *   router: AppRouter,
 *   pages: {
 *     catalog: { views: { ready: catalogView } },
 *     project: {
 *       views: { ready: projectView, loading: projectLoading, error: projectError },
 *       transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
 *     },
 *   },
 * })
 * ```
 *
 * @since 0.1.0
 * @category Pages
 */
export const Transitions = /*#__PURE__*/ Schema.Struct({
  /** How its screen comes in: a `Motion`, or a View Transition type of the app's own. */
  enter: /*#__PURE__*/ Schema.optional(MotionInput),
  /** How it goes out, together with the enter of the screen that takes its place. */
  exit: /*#__PURE__*/ Schema.optional(MotionInput),
})
export type Transitions = typeof Transitions.Type

/** The page of one route, as `WebRouter.define` takes it under the route's id. */
export interface Spec<R extends AnyRoute, T extends ViewTools = ViewTools, Needs = unknown, ClientNeeds = unknown> {
  /** Its screen by state: `ready` with the loader's data; `loading`, `error` and the
   * `frame` around them are optional. Each can be `Page.lazy(() => import(…))`. */
  readonly views: RouteView<R, T, Needs, ClientNeeds>
  /** Declarative document metadata (`title`, `htmlAttributes`, `meta`, `links`) composed
   * from outermost layout to innermost page on both server and client. */
  readonly head?: HeadSpec<R, Needs>
  readonly transitions?: Transitions
}

/** A view whose module loads when its route is about to be drawn, beside its data:
 * `Page.lazy(() => import("./activity.page").then((m) => m.activityView))`. The
 * module is loaded once and kept; one that fails is asked again on the next try.
 *
 * @since 0.1.0
 * @category Pages
 */
export const lazy: <V>(load: () => Promise<V>) => LazyOf<V> = lazyView

/** A view loaded from a module of its own when its route is about to be drawn: what
 * `Page.lazy` returns.
 *
 * @since 0.1.0
 * @category Pages
 */
export type Lazy<V> = LazyOf<V>

/** The states a page draws.
 *
 * @since 0.1.0
 * @category Pages
 */
export const State = /*#__PURE__*/ Schema.Literals(["ready", "loading", "error", "frame"])
export type State = typeof State.Type

/** What a page's view of that state is given, for a view written apart. */
export type Props<R extends AnyRoute, S extends State, T extends ViewTools = ViewTools> = S extends "ready"
  ? ReadyProps<R, T>
  : S extends "error"
    ? ErrorViewProps<ErrorOf<R>, T>
    : FrameProps<R, T>

/** A page's view of that state, written apart: `const projectView: Page.View<typeof project, "ready"> = (props) => …`. */
export type View<R extends AnyRoute, S extends State = "ready", T extends ViewTools = ViewTools> = Draw<Props<R, S, T>>

/** A page's view of that state, given at once or lazily. */
export type Input<
  R extends AnyRoute,
  S extends State = "ready",
  T extends ViewTools = ViewTools,
  Needs = unknown,
  ClientNeeds = unknown,
> = ViewInput<Props<R, S, T>, Needs, ClientNeeds>

// Every route has its page ----------------------------------------------------

/** The pages given are not one for each route of the tree: what the types say already,
 * said of what they cannot see (pages written in JavaScript, or typed too wide).
 *
 * @since 0.1.0
 * @category Errors
 */
export class InvalidPages
  extends /*#__PURE__*/ Schema.TaggedError<InvalidPages>()("InvalidPages", {
    /** Routes of the tree with no page. */
    missing: /*#__PURE__*/ Schema.Array(Schema.String),
    /** Pages under an id no route of the tree has. */
    extra: /*#__PURE__*/ Schema.Array(Schema.String),
    /** Ids that more than one route of the tree has: an id names one route only. */
    shared: /*#__PURE__*/ Schema.Array(Schema.String),
  })
{
  override get message() {
    // Each thing that is wrong, said only if some route has it.
    const said = [
      { what: "routes with an id another route of the tree also has", ids: this.shared },
      { what: "routes with no page", ids: this.missing },
      { what: "pages for ids that are not in routes", ids: this.extra },
    ]
      .filter(({ ids }) => ids.length > 0)
      .map(({ what, ids }) => `${what}: ${ids.join(", ")}`)
    return `The pages are not one per route. ${said.join("; ")}.`
  }
}

/** A views table made for another route tree than the router's: the outlet draws a
 * route by the table of the tree it is mounted in, never by one of another tree.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ForeignViews extends /*#__PURE__*/ Schema.TaggedError<ForeignViews>()("ForeignViews", {}) {
  override get message() {
    return "The views table belongs to another route tree than the router's."
  }
}

/** One page for each route of the tree, layouts and their children included, under
 * the route's id: each typed by its route. */
/** A page for each route. `Needs` is what their ready views' components may use: any,
 * for what the app is handed (`WebRouter.define` reads what each says); none, for a
 * table the app types by hand (`PagesOf` on the web). */
export type PagesOf<
  Routes extends AnyRoute,
  T extends ViewTools = ViewTools,
  Needs = unknown,
  ClientNeeds = unknown,
> = { readonly [R in Routes as IdOf<R>]: Spec<R, T, Needs, ClientNeeds> }
