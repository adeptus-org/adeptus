import { Array as Arr, Boolean as Bool, Effect, Option, Result } from "effect"
import type { Context } from "effect"
import type { AnyRoute, AsLayout, ErrorOf, HrefArgs, HrefError, RouteTree } from "../core/Route"
import { flatten } from "../core/Route"
import type { Router as RouterService, ServiceClass } from "../core/Router"
import type { RouteId } from "../core/Ids"
import { unsafeCoerce } from "../core/coerce"
import { InvalidPages } from "./Page"
import type { Spec } from "./Page"
import { erase, fromEntries } from "./View"
import type { Draw, ErrorViewProps, View, Views, ViewTools } from "./View"
import type { NotFoundProps } from "./defaults"

/** One page for each route of the tree, layouts and their children included, under
 * the route's id: each typed by its route. */
export type PagesOf<Routes extends AnyRoute> = { readonly [R in Routes as R["id"]]: Spec<R> }

/** Unknown when the pages are under the tree's ids alone; otherwise an object naming
 * the ids no route has, which the pages cannot be. The record's own type says what is
 * missing; this says what is left over, also of a variable or a spread, where
 * TypeScript checks no excess property. */
export type NoExtra<Routes extends AnyRoute, P> = [Exclude<Extract<keyof P, string>, Routes["id"]>] extends [never] ? unknown
  : { readonly "pages of routes that are not in `routes`": Exclude<Extract<keyof P, string>, Routes["id"]> }

/** The app's own screens, for what no route draws. Each left out is the router's. */
export interface Screens<Routes extends AnyRoute> {
  /** An address no route has. */
  readonly notFound?: View<NotFoundProps> | Draw<NotFoundProps>
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly error?: View<ErrorViewProps<ErrorOf<Routes>>> | Draw<ErrorViewProps<ErrorOf<Routes>>>
  /** For a route with no `loading` view of its own. */
  readonly loading?: View<ViewTools> | Draw<ViewTools>
}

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
  readonly router: Context.Service<Self, RouterService<Routes | AsLayout<Layouts>>>
  /** Its routes, each at its path: what the router matches and links with. */
  readonly tree: RouteTree<Routes, Services, Reads, Layouts>
  /** The pages, made for each mount or request. */
  readonly pages: Effect.Effect<PagesOf<Routes>, never, PR>
  readonly screens: Screens<Routes>
  /** A route's address in this app, before it is mounted: from its params and
   * `{ search }`. Throws what `hrefResult` says. */
  readonly href: <R extends Routes>(route: R, ...args: HrefArgs<R>) => string
  readonly hrefResult: <R extends Routes>(route: R, ...args: HrefArgs<R>) => Result.Result<string, HrefError>
  readonly link: <R extends Routes>(route: R, ...args: HrefArgs<R>) => Effect.Effect<string, HrefError>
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
>(
  definition: {
    readonly router: ServiceClass<Self, Id, Routes, Services, Reads, Layouts>
    readonly pages: (P & NoExtra<Routes, P>) | Effect.Effect<P & NoExtra<Routes, P>, never, PR>
    readonly screens?: Screens<Routes>
  },
): Definition<Routes, Services, Reads, PR, Layouts, Self> => {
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

/** A page as the table holds it, whatever its route. */
interface AnySpec {
  readonly views: Parameters<typeof erase>[0]
  readonly transitions?: Spec<AnyRoute>["transitions"]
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
    const mounted = flatten(tree.mounted)
    // Read as any route's pages: each was typed by its route by `define`.
    const given = new Map<RouteId, AnySpec>(Object.entries(unsafeCoerce<Readonly<Record<string, AnySpec>>>(pages)))
    const ids = Arr.dedupe(mounted.map((route) => route.id))
    const found = {
      // An id is what the router's state and the pages are keyed by: one route each.
      shared: ids.filter((id) => mounted.filter((route) => route.id === id).length > 1),
      missing: ids.filter((id) => !given.has(id)),
      extra: [...given.keys()].filter((id) => !ids.includes(id)),
    }
    return Bool.match(Object.values(found).every((wrong) => wrong.length === 0), {
      onFalse: () => Effect.fail(new InvalidPages(found)),
      onTrue: () =>
        Effect.succeed(fromEntries<Routes>(
          // Each page's views, held erased in the table.
          Arr.getSomes(ids.map((id) =>
            Option.map(Option.fromNullishOr(given.get(id)), (page) => [id, { view: erase(page.views), ...page.transitions }] as const)
          )),
        )),
    })
  })
