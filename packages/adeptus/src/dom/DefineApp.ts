import { Route, type ReadServicesIn, type RoutesOf, type ServicesIn } from "../core/route/Route"
import { Router } from "../core/router/Router"
import { define as defineRouter, type Definition, type ClientViewNeeds, type ViewNeeds } from "./Definition"
import { pageSpec, type DeclaredPage } from "./DefinePage"
import type { ScreensOf } from "./defaults"

type Entries<P extends DeclaredPage> = ReadonlyArray<P extends DeclaredPage ? { path: P["id"]; route: P } : never>
type Pages<P extends DeclaredPage> = { [R in P as R["id"]]: ReturnType<R[typeof pageSpec]> }
type Routes<P extends DeclaredPage> = RoutesOf<Entries<P>>
interface AppRouter<P> {
  readonly "~appRouter": P
}

let nextId = 0

/** Mount each page once, keyed by its path. The result works with both `start` and `ServerRouter.handler`. */
export function define<
  const P extends readonly [DeclaredPage, ...Array<DeclaredPage>],
  const S extends ScreensOf<Routes<P[number]>> = ScreensOf<Routes<P[number]>>,
>(options: { readonly pages: P; readonly screens?: S }): Definition<
  Routes<P[number]>,
  ServicesIn<Entries<P[number]>> | ViewNeeds<Routes<P[number]>, Pages<P[number]>, S> | ClientViewNeeds<Routes<P[number]>, Pages<P[number]>, S>,
  ReadServicesIn<Entries<P[number]>> | ViewNeeds<Routes<P[number]>, Pages<P[number]>, S>,
  never,
  never,
  AppRouter<P>
>
export function define(options: { readonly pages: ReadonlyArray<DeclaredPage>; readonly screens?: ScreensOf<never> }): unknown {
  const entries = options.pages.map(route => ({ path: route.id, route }))
  const tree = Route.tree(entries)
  const router = Router.Service<AppRouter<typeof options.pages>>()("adeptus/App/" + nextId++, tree)
  const pages = Object.fromEntries(options.pages.map(route => [route.id, route[pageSpec]()]))
  return defineRouter({ router, pages, screens: options.screens })
}
