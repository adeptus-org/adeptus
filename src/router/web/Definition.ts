import { Array as Arr, Boolean as Bool, Effect, Option } from "effect"
import type { AnyRoute, ErrorOf, RoutesOf } from "../core/Route"
import { flatten } from "../core/Route"
import type { RouteId } from "../core/Ids"
import type { OutletOptions } from "./Outlet"
import { InvalidPages } from "./Page"
import type { Spec } from "./Page"
import { erase, fromEntries } from "./View"
import type { ErrorViewProps, View, Views } from "./View"

/** Every route of the tree under the ones given. */
export type TreeOf<Routes extends ReadonlyArray<AnyRoute>> = RoutesOf<Routes[number]>

/** One page for each route of the tree, layouts and their children included, under
 * the route's id: each typed by its route. */
export type PagesOf<Routes extends ReadonlyArray<AnyRoute>> = { readonly [R in TreeOf<Routes> as R["id"]]: Spec<R> }

/** Unknown when the pages are under the tree's ids alone; otherwise an object naming
 * the ids no route has, which the pages cannot be. The record's own type says what is
 * missing; this says what is left over, also of a variable or a spread, where
 * TypeScript checks no excess property. */
export type NoExtra<Routes extends ReadonlyArray<AnyRoute>, P> = [Exclude<Extract<keyof P, string>, TreeOf<Routes>["id"]>] extends [never] ? unknown
  : { readonly "pages of routes that are not in `routes`": Exclude<Extract<keyof P, string>, TreeOf<Routes>["id"]> }

/** The app's own screens, for what no route draws. Each left out is the router's. */
export interface Screens<Routes extends ReadonlyArray<AnyRoute>> {
  /** An address no route has. */
  readonly notFound?: OutletOptions["notFound"]
  /** For a route with no `error` view of its own, and for a view whose module did
   * not load: typed by the errors of every route of the tree. */
  readonly error?: View<ErrorViewProps<ErrorOf<TreeOf<Routes>>>>
  /** For a route with no `loading` view of its own. */
  readonly loading?: OutletOptions["loadingView"]
}

/**
 * An app on the web: its routes, a page for each, and its own screens. What
 * `WebRouter.define` gives, and what the client (`WebRouter.layer`, `start`) and the
 * server (`ServerRouter.handler`) mount. A declaration only: each mount, and each
 * request on a server, makes its pages of its own (the state of its lazy imports
 * included). `PR` is what making the pages asks for, when they are an Effect.
 */
export interface Definition<Routes extends ReadonlyArray<AnyRoute>, PR = never> {
  readonly _tag: "WebRouterDefinition"
  /** The routes, as given: the layouts carry their children. */
  readonly routes: Routes
  /** The pages, made for each mount or request. */
  readonly pages: Effect.Effect<PagesOf<Routes>, never, PR>
  readonly screens: Screens<Routes>
}

/** The routes of an app. */
export type RoutesOfApp<D> = D extends Definition<infer Routes, infer _PR> ? Routes : never

/** Whether the pages are the Effect that makes them, not the pages themselves. */
const isMaking = <P, PR>(pages: P | Effect.Effect<P, never, PR>): pages is Effect.Effect<P, never, PR> => Effect.isEffect(pages)

/** The pages given at once, or the Effect that makes them: the Effect, either way. */
const making = <P, PR>(pages: P | Effect.Effect<P, never, PR>): Effect.Effect<P, never, PR> => {
  if (isMaking(pages)) return pages
  return Effect.succeed(pages)
}

/**
 * The app: its routes, one page for each route of the tree by its id, and its own
 * screens. Synchronous, and a declaration only: nothing is built until it is mounted.
 * A view written inline here is typed by its route and state. A page missing, one
 * under an id no route has, or a view whose props are not its route's does not
 * compile. The pages can be an Effect that makes them, with services of its own (a
 * request's language, on a server): made for each mount, and for each request.
 *
 * ```ts
 * export const app = WebRouter.define({
 *   routes: [catalog, project],
 *   pages: {
 *     catalog: { views: { ready: catalogView } },
 *     project: { views: { ready: projectView, loading: projectLoading } },
 *   },
 *   screens: { notFound: notFoundView },
 * })
 * ```
 */
export const define = <const Routes extends ReadonlyArray<AnyRoute>, const P extends PagesOf<Routes>, PR = never>(
  definition: {
    readonly routes: Routes
    readonly pages: (P & NoExtra<Routes, P>) | Effect.Effect<P & NoExtra<Routes, P>, never, PR>
    readonly screens?: Screens<Routes>
  },
): Definition<Routes, PR> => ({
  _tag: "WebRouterDefinition",
  routes: definition.routes,
  pages: Effect.map(making(definition.pages), (pages): PagesOf<Routes> => pages),
  screens: definition.screens ?? {},
})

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
export const tableOf = <Routes extends ReadonlyArray<AnyRoute>>(
  routes: Routes,
  pages: PagesOf<Routes>,
): Effect.Effect<Views<TreeOf<Routes>>, InvalidPages> =>
  Effect.suspend(() => {
    const tree = flatten(routes)
    const given = new Map<RouteId, AnySpec>(Object.entries<AnySpec>(pages))
    const ids = Arr.dedupe(tree.map((route) => route.id))
    const found = {
      // An id is what the router's state and the pages are keyed by: one route each.
      shared: ids.filter((id) => tree.filter((route) => route.id === id).length > 1),
      missing: ids.filter((id) => !given.has(id)),
      extra: [...given.keys()].filter((id) => !ids.includes(id)),
    }
    return Bool.match(Object.values(found).every((wrong) => wrong.length === 0), {
      onFalse: () => Effect.fail(new InvalidPages(found)),
      onTrue: () =>
        Effect.succeed(fromEntries<TreeOf<Routes>>(
          // Each page's views, typed by its route by `define`, held erased in the table.
          Arr.getSomes(ids.map((id) =>
            Option.map(Option.fromNullishOr(given.get(id)), (page) => [id, { view: erase(page.views), ...page.transitions }] as const)
          )),
        )),
    })
  })
