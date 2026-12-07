import { Array as Arr, Boolean as Bool, Effect, Option, Result } from "effect"
import type { AnyRoute, AsLayout, ErrorOf, HrefArgs, HrefError, LayoutsIn, ReadServicesIn, RoutesOf, RouteTree, ServicesIn, TreeEntry, ValidEntries } from "../core/Route"
import { flatten, Route } from "../core/Route"
import type { RouteId } from "../core/Ids"
import { unsafeCoerce } from "../core/coerce"
import type { OutletOptions } from "./Outlet"
import { InvalidPages } from "./Page"
import type { Spec } from "./Page"
import { erase, fromEntries } from "./View"
import type { ErrorViewProps, View, Views } from "./View"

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
  readonly notFound?: OutletOptions["notFound"]
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly error?: View<ErrorViewProps<ErrorOf<Routes>>>
  /** For a route with no `loading` view of its own. */
  readonly loading?: OutletOptions["loadingView"]
}

/**
 * An app on the web: its routes, each at its path (`Route.tree`), a page for each, and
 * its own screens. What `WebRouter.define` gives, and what the client
 * (`WebRouter.layer`, `start`) and the server (`ServerRouter.handler`) mount. Its tree
 * is resolved once; each mount, and each request on a server, makes its pages of its
 * own (the state of its lazy imports included). `Services` is what its routes ask of
 * the app, `Reads` what reading them does, and `PR` what making its pages asks for,
 * when they are an Effect.
 */
export interface Definition<Routes extends AnyRoute, Services = unknown, Reads = unknown, PR = never, Layouts extends AnyRoute = AnyRoute> {
  readonly _tag: "WebRouterDefinition"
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
export type RoutesOfApp<D> = D extends Definition<infer Routes, infer _S, infer _R, infer _PR, infer Layouts> ? Routes | AsLayout<Layouts> : never

/** Whether the pages are the Effect that makes them, not the pages themselves. */
const isMaking = <P, PR>(pages: P | Effect.Effect<P, never, PR>): pages is Effect.Effect<P, never, PR> => Effect.isEffect(pages)

/** The pages given at once, or the Effect that makes them: the Effect, either way. */
const making = <P, PR>(pages: P | Effect.Effect<P, never, PR>): Effect.Effect<P, never, PR> => {
  if (isMaking(pages)) return pages
  return Effect.succeed(pages)
}

/**
 * The app: its routes, each at its path, one page for each route of the tree by its
 * id, and its own screens. Paths at the top are absolute; under a layout, relative to
 * it, its `index` at its own. The tree is resolved here, once (`Route.tree`): a path
 * whose params are not its route's does not compile, and two pages that claim the
 * same URLs throw `InvalidTree`, also of entries the types could not see. A view
 * written inline is typed by its route and state. A page missing, one under an id no
 * route has, or a view whose props are not its route's does not compile. The pages
 * can be an Effect that makes them, with services of its own (a request's language,
 * on a server): made for each mount, and for each request.
 *
 * ```ts
 * export const app = WebRouter.define({
 *   routes: [
 *     { path: "/", route: catalog },
 *     { path: "/projects/:id", layout: projectLayout, index: project, children: [{ path: "editar", route: projectEdit }] },
 *   ],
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
  const Entries extends ReadonlyArray<TreeEntry>,
  const P extends PagesOf<RoutesOf<Entries>>,
  PR = never,
>(
  definition: {
    readonly routes: Entries & ValidEntries<Entries>
    readonly pages: (P & NoExtra<RoutesOf<Entries>, P>) | Effect.Effect<P & NoExtra<RoutesOf<Entries>, P>, never, PR>
    readonly screens?: Screens<RoutesOf<Entries>>
  },
): Definition<RoutesOf<Entries>, ServicesIn<Entries>, ReadServicesIn<Entries>, PR, LayoutsIn<Entries>> => {
  const tree = Route.tree<Entries>(definition.routes)
  return {
    _tag: "WebRouterDefinition",
    tree,
    pages: Effect.map(making(definition.pages), (pages): PagesOf<RoutesOf<Entries>> => pages),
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
