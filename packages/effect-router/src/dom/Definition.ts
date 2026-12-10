import { Array as Arr, Boolean as Bool, Effect } from "effect"
import type { Context } from "effect"
import type { AnyRoute, AsLayout, GivenAt, RouteTree } from "../core/route/Route"
import { flatten, rootsOf, sharedRouteIds } from "../core/route/Route"
import type { RouterOf, ServiceClass } from "../core/router/Router"
import { InvalidPages } from "../screen/page/Page"
import { pagesRegistry } from "../screen/view/ViewRegistry"
import type { PagesOf, Views, ViewTools } from "./DomView"
import type { Lazy } from "../screen/view/View"
import type { ScreensOf } from "./defaults"

/** A page for each route, as an app types a table of them by hand: their views'
 * components use no service. Pages whose components do are typed by what
 * `Page.template` returns: given to `WebRouter.define` as they are, or `satisfies` this. */
export type { PagesOf } from "./Page"
export type { Screens } from "./defaults"


/** Unknown when the pages are under the tree's ids alone; otherwise an object naming
 * the ids no route has, which the pages cannot be. The record's own type says what is
 * missing; this says what is left over, also of a variable or a spread, where
 * TypeScript checks no excess property. */
export type NoExtra<Routes extends AnyRoute, P> = [Exclude<Extract<keyof P, string>, Routes["id"]>] extends [never] ? unknown
  : { readonly "pages of routes that are not in `routes`": Exclude<Extract<keyof P, string>, Routes["id"]> }


/** What a view says its components use: nothing for a view of its own DOM code, which
 * has no components; whatever a described view says, a lazy one's included. */
type NeedsOfView<V> = V extends Lazy<infer Loaded> ? NeedsOfView<Loaded>
  : "~needs" extends keyof V ? V extends { readonly "~needs"?: () => infer N } ? N : never
  : never
type ReadyOf<Spec> = Spec extends { readonly views: { readonly ready: infer V } } ? V : never
/** A page's views of the states that have no level: loading, error and frame. */
type StatesOf<Spec> = Spec extends { readonly views: infer Views } ? Views[Extract<keyof Views, "loading" | "error" | "frame">] : never

/**
 * What the views of an app's pages use that their place in the tree does not give
 * them: for each page, what its ready view's components use, but what the layouts
 * above its route provide (and its own guards give). What is left the app provides,
 * as it does what its routes ask: `WebRouter.define` adds it to what the app is asked
 * for, on the client and on a server. A component used where no layout provides its
 * service, with an app that does not either, does not compile where the app is mounted.
 * The views of a page's other states (loading, error, frame) and the app's own screens
 * are drawn in no level: all they use is asked of the app.
 */
export type ViewNeeds<Routes, P, S = {}> =
  | { readonly [Id in keyof P]: Exclude<NeedsOfView<ReadyOf<P[Id]>>, GivenAt<Routes, Id>> | NeedsOfView<StatesOf<P[Id]>> }[keyof P]
  | ScreenNeeds<S>
/** What the app's own screens use. An app that gives none leaves `S` as wide as it may
 * be (a default would break the typing of a screen written in place): then none. */
type ScreenNeeds<S> = ScreensOf<AnyRoute> extends S ? never : NeedsOfView<S[keyof S]>

/**
 * An app on the web: its router (`Router.Service`, which holds its tree), a page for
 * each route, and its own screens. What `WebRouter.define` gives, and what the client
 * (`WebRouter.layer`, `start`) and the server (`ServerRouter.handler`) mount. Each
 * mount, and each request on a server, makes its pages of its own (the state of its
 * lazy imports included). `Services` is what its routes ask of the app, `Reads` what
 * reading them does, `PR` what making its pages asks for, when they are an Effect, and
 * `Self` its router's identity in the graph.
 */
export interface Definition<Routes extends AnyRoute, Services = unknown, Reads = unknown, PR = never, Layouts extends AnyRoute = AnyRoute, Self = unknown> {
  readonly _tag: "WebRouterDefinition"
  /** Its router: what the client's Layer builds, and whoever needs it asks for. */
  readonly router: Context.Service<Self, RouterOf<Routes, Services, Reads, Layouts>>
  /** Its routes, each at its path: what the router matches and links with. */
  readonly tree: RouteTree<Routes, Services, Reads, Layouts>
  /** The pages, made for each mount or request. */
  readonly pages: Effect.Effect<PagesOf<Routes>, never, PR>
  readonly screens: ScreensOf<Routes | AsLayout<Layouts>>
  /** A route's address in this app, before it is mounted: from its params and
   * `{ search }`. Throws what `hrefResult` says. */
  readonly href: RouteTree<Routes>["href"]
  readonly hrefResult: RouteTree<Routes>["hrefResult"]
  readonly link: RouteTree<Routes>["link"]
}

/** The routes of an app, its layouts marked as its tree mounts them: what its router
 * is typed by. */
export type RoutesOfApp<D> = D extends Definition<infer Routes, infer _S, infer _R, infer _PR, infer Layouts, infer _Self> ? Routes | AsLayout<Layouts> : never

/** Whether the pages are the Effect that makes them, not the pages themselves. */
const isMaking = <P, PR>(pages: P | Effect.Effect<P, never, PR>): pages is Effect.Effect<P, never, PR> => Effect.isEffect(pages)

/** The pages given at once, or the Effect that makes them: the Effect, either way. */
const making = <P, PR>(pages: P | Effect.Effect<P, never, PR>): Effect.Effect<P, never, PR> => {
  if (isMaking(pages)) return pages
  return Effect.succeed(pages)
}

/**
 * The app: its router (`Router.Service`, its routes each at its path), one page for
 * each route of its tree by its id, and its own screens. A view written inline is
 * typed by its route and state. A page missing, one under an id no route has, or a
 * view whose props are not its route's does not compile. The pages can be an Effect
 * that makes them, with services of its own (a request's language, on a server): made
 * for each mount, and for each request. Whoever only navigates asks for the router
 * (`yield* Shop`), never for the pages.
 *
 * ```ts
 * export class Shop extends Router.Service<Shop>()("app/Shop", Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/projects/:id", layout: projectLayout, index: project, children: [{ path: "editar", route: projectEdit }] },
 * ])) {}
 *
 * export const app = WebRouter.define({
 *   router: Shop,
 *   pages: {
 *     catalog: { views: { ready: catalogView } },
 *     "project-layout": { views: { ready: projectLayoutView } },
 *     project: { views: { ready: projectView, loading: projectLoading } },
 *     "project-edit": { views: { ready: projectEditView } },
 *   },
 *   screens: { notFound: notFoundView },
 * })
 * app.href(projectEdit, { id })   // /projects/<id>/editar
 * ```
 */
export const define = <
  Self,
  const Id extends string,
  Routes extends AnyRoute,
  Services,
  Reads,
  Layouts extends AnyRoute,
  const P extends PagesOf<Routes>,
  PR = never,
  const S extends ScreensOf<Routes | AsLayout<Layouts>> = ScreensOf<Routes | AsLayout<Layouts>>,
>(
  definition: {
    readonly router: ServiceClass<Self, Id, Routes, Services, Reads, Layouts>
    readonly pages: (P & NoExtra<Routes, P>) | Effect.Effect<P & NoExtra<Routes, P>, never, PR>
    readonly screens?: S
  },
): Definition<Routes, Services | ViewNeeds<Routes, P, S>, Reads | ViewNeeds<Routes, P, S>, PR, Layouts, Self> => {
  const tree = definition.router.tree
  return {
    _tag: "WebRouterDefinition",
    router: definition.router,
    tree,
    pages: Effect.map(making(definition.pages), (pages): PagesOf<Routes> => pages),
    screens: definition.screens ?? {},
    href: tree.href,
    hrefResult: tree.hrefResult,
    link: tree.link,
  }
}

/**
 * The table the outlet and the transitions read, from the pages: one for each route of
 * the tree, its layouts and their children included. The types say so already; this
 * says it of what they cannot see. A table of its own for each call: each mount and
 * each request keeps the state of its lazy imports apart.
 */
export const tableOf = <Routes extends AnyRoute>(
  tree: RouteTree<Routes, unknown, unknown>,
  pages: PagesOf<Routes>,
): Effect.Effect<Views<Routes>, InvalidPages> =>
  Effect.suspend(() => {
    const mounted = flatten(rootsOf(tree))
    const given = new Set(Object.keys(pages))
    const ids = Arr.dedupe(mounted.map((route) => route.id))
    const found = {
      // An id is what the router's state and the pages are keyed by: one route each.
      shared: sharedRouteIds(mounted),
      missing: ids.filter((id) => !given.has(id)),
      extra: [...given.keys()].filter((id) => !ids.includes(id)),
    }
    return Bool.match(Object.values(found).every((wrong) => wrong.length === 0), {
      onFalse: () => Effect.fail(new InvalidPages(found)),
      onTrue: () => Effect.succeed(pagesRegistry<Routes, ViewTools>(tree, pages)),
    })
  })
