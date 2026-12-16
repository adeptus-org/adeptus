import { InvalidDeclaration, InvalidRoutes } from "../core/errors"
import { serviceSuffix } from "../core/effect/services"
import { Route } from "../core/route/Route"
import type {
  AsLayout,
  LayoutEntry,
  LayoutsIn,
  ReadServicesIn,
  RoutesOf,
  ServicesIn,
  TreeEntry,
} from "../core/route/Route"
import { Router } from "../core/router/Router"
import {
  define as defineRouter,
  type Definition,
  type ClientViewNeeds,
  type ServerViewNeeds,
  type ViewNeeds,
} from "./Definition"
import { pageSpec, type Branch, type DeclaredPage, type Layout, type PageList } from "./DefinePage"
import type { ScreensOf } from "./defaults"

// Descriptors already have absolute IDs. Only Route.tree's child paths are relative.
type Relative<Path extends string, Prefix extends string> = Prefix extends ""
  ? Path
  : Path extends Prefix
    ? ""
    : Path extends `${Prefix extends "/" ? "" : Prefix}/${infer Rest}`
      ? Rest
      : never
type Entries<B extends Branch, Prefix extends string = ""> = ReadonlyArray<
  B extends DeclaredPage
    ? { path: Relative<B["id"], Prefix>; route: B }
    : B extends Layout
      ? Layout extends B
        ? LayoutEntry
        : {
            path: Relative<B["path"], Prefix>
            layout: B["layout"]
            children: Entries<B["pages"][number], B["path"]>
          }
      : never
>
type Routes<B extends Branch> = RoutesOf<Entries<B>>
type Layouts<B extends Branch> = LayoutsIn<Entries<B>>
type AppScreens<B extends Branch> = ScreensOf<Routes<B> | AsLayout<Layouts<B>>>
type Pages<B extends Branch> = { [R in Extract<Routes<B>, DeclaredPage> as R["id"]]: ReturnType<R[typeof pageSpec]> }
interface AppRouter<P> {
  readonly "~appRouter": P
}

function relative(path: string, route: DeclaredPage, group?: Layout) {
  if (!group) return path
  const parent = group.path
  const prefix = parent === "/" ? "/" : parent + "/"
  if (path !== parent && !path.startsWith(prefix)) {
    throw new InvalidDeclaration({
      api: "App.layout",
      reason: "outside-layout",
      subject: `"${path}" under "${parent}"`,
    })
  }
  // Link encoding uses the child's codec. The parent must decode the very same segment.
  for (const [name, codec] of Object.entries(group.layout.params?.fields ?? {})) {
    if (route.params?.fields[name]?.ast !== codec.ast) {
      throw new InvalidDeclaration({
        api: "App.layout",
        reason: "incompatible-param",
        subject: `":${name}" on "${path}" under "${parent}"`,
      })
    }
  }
  if (path === parent) return ""
  // Route.tree interprets an empty child path as the exact parent URL.
  if (path === prefix) {
    throw new InvalidDeclaration({
      api: "App.layout",
      reason: "empty-child-path",
      subject: `"${path}" under "${parent}"`,
    })
  }
  return path.slice(prefix.length)
}

/** Mount each page once, keyed by its path. The result works with both `start` and `ServerRouter.handler`.
 *
 * `screens` replaces the app's default loading, error and not-found screens. It throws
 * `InvalidDeclaration` for a layout with no pages or a child outside its layout's path.
 *
 * @since 0.1.0
 * @category Hosting
 */
export function define<
  const P extends PageList,
  const S extends AppScreens<P[number]> = AppScreens<P[number]>,
>(options: {
  readonly pages: P
  readonly screens?: S
}): Definition<
  Routes<P[number]>,
  | ServicesIn<Entries<P[number]>>
  | ViewNeeds<Routes<P[number]>, Pages<P[number]>, S>
  | ClientViewNeeds<Routes<P[number]>, Pages<P[number]>, S>,
  ReadServicesIn<Entries<P[number]>> | ServerViewNeeds<Routes<P[number]>, Pages<P[number]>, S>,
  never,
  Layouts<P[number]>,
  AppRouter<P>
>
export function define(options: {
  readonly pages: ReadonlyArray<Branch>
  readonly screens?: ScreensOf<never>
}): unknown {
  const pages: Record<string, ReturnType<DeclaredPage[typeof pageSpec]>> = {}
  function entries(branches: ReadonlyArray<Branch>, parent?: Layout): ReadonlyArray<TreeEntry> {
    return branches.map((branch) => {
      if (!("layout" in branch)) {
        pages[branch.id] = branch[pageSpec]()
        return { path: relative(branch.id, branch, parent), route: branch }
      }
      const path = relative(branch.path, branch.layout, parent)
      if (!branch.pages?.length) {
        throw new InvalidDeclaration({ api: "App.layout", reason: "empty-layout", subject: branch.path })
      }
      const { layout } = branch
      if (Object.hasOwn(pages, layout.id)) throw new InvalidRoutes({ intents: [], shared: [layout.id] })
      pages[layout.id] = layout[pageSpec]()
      return { path, layout, children: entries(branch.pages, branch) }
    })
  }
  const tree = Route.tree(entries(options.pages))
  const router = Router.Service<AppRouter<typeof options.pages>>()("adeptus/App/" + serviceSuffix(), tree)
  return defineRouter({ router, pages, screens: options.screens ?? {} })
}
