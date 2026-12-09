import { Array as Arr, Boolean as Bool, Match as Matching, Option } from "effect"
import { InvalidTree } from "../errors"
import { addressOf } from "./Address"
import { hrefIn, hrefResultIn, linkIn } from "./Links"
import { MountedTree, RouteDescriptor } from "./Mount"
import { flatten } from "./Nodes"
import { paramName } from "./Selection"
import type { MountedRoute } from "./Shapes"
import type { LayoutsIn, ReadServicesIn, RouteTree, RoutesOf, ServicesIn, TreeEntry, ValidEntries } from "./TreeTypes"

// The app's routes mounted at their paths, checked once: the tree the router matches
// and links with.


/** The path of a route under its layout's. */
const joined = (prefix: string, path: string): string =>
  Matching.value({ prefix, path }).pipe(
    Matching.when({ path: "" }, () => prefix),
    Matching.when({ prefix: "" }, () => path),
    Matching.when({ prefix: "/" }, () => `/${path}`),
    Matching.orElse(() => `${prefix}/${path}`),
  )

/** A path's params, by name. */
const paramsOfPath = (path: string): ReadonlyArray<string> => Arr.getSomes(path.split("/").map(paramName))

/** The URLs a page's path claims, whatever its params are named: `/projects/:`. */
const patternOf = (path: string): string =>
  path.split("/").map((part) => Option.match(paramName(part), { onNone: () => part, onSome: () => ":" })).join("/")

/** Each entry carries its declared role into matching and validation. */
const mountedIn = (entries: ReadonlyArray<TreeEntry>, prefix: string): ReadonlyArray<MountedRoute> =>
  entries.map((entry) => {
    const path = joined(prefix, entry.path)
    if ("route" in entry) return RouteDescriptor.mountAt(entry.route, path, "Page", [])
    const index = entry.index == null ? [] : [RouteDescriptor.mountAt(entry.index, path, "Page", [])]
    return RouteDescriptor.mountAt(entry.layout, path, "Layout", [...index, ...mountedIn(entry.children ?? [], path)])
  })

/** What is wrong with a tree, if anything: two pages that claim the same URLs, a path
 * whose params are not its route's, a route mounted twice. */
const problemsOf = (placed: ReadonlyArray<MountedRoute>) => {
  const pages = placed.filter((one) => one.role === "Page")
  const byPattern = Arr.groupBy(pages, (one) => patternOf(one.path))
  const collisions = Object.values(byPattern).filter((same) => same.length > 1).map((same) => ({
    routeIds: same.map((one) => one.id),
    paths: same.map((one) => one.path),
  }))
  const params = placed.flatMap((one) => {
    const named = [...paramsOfPath(one.path)].sort()
    const schema = Object.keys(one.params?.fields ?? {}).sort()
    return Bool.match(named.length === schema.length && named.every((field, i) => field === schema[i]), {
      onTrue: () => [],
      onFalse: () => [{ routeId: one.id, path: one.path, pathParams: named, routeParams: schema }],
    })
  })
  const repeated = Arr.dedupe(placed.map((one) => one.descriptor).filter((route, i, all) => all.indexOf(route) !== i).map((route) => route.id))
  return { collisions, params, repeated }
}

/**
 * The app's routes, each at its path, resolved once: the paths each is drawn at, its
 * layouts' included, checked against each route's params; the URLs each page claims,
 * checked against every other's; and the order they are matched in, a static segment
 * before a param. The router matches with it and links with it, on the client and on
 * a server. Paths at the top are absolute; under a layout, relative to it. Throws
 * `InvalidTree` with what is wrong, also of entries the types could not see.
 *
 * ```ts
 * const routes = Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/projects/:id", layout: projectLayout, index: project, children: [{ path: "editar", route: projectEdit }] },
 * ])
 * routes.href(projectEdit, { id })   // /projects/<id>/editar
 * ```
 */
export function tree<const Entries extends ReadonlyArray<TreeEntry>>(
  entries: Entries & ValidEntries<Entries>,
): RouteTree<RoutesOf<Entries>, ServicesIn<Entries>, ReadServicesIn<Entries>, LayoutsIn<Entries>>
export function tree(entries: ReadonlyArray<TreeEntry>): RouteTree {
  const mounted = Object.freeze(mountedIn(entries, ""))
  const nodes = flatten(mounted)
  const problems = problemsOf(nodes)
  if (problems.collisions.length + problems.params.length + problems.repeated.length > 0) throw new InvalidTree(problems)
  const lookup = new MountedTree(mounted)
  const result = Object.assign(lookup, {
    _tag: "RouteTree",
    link: linkIn.bind(undefined, lookup),
    hrefResult: hrefResultIn.bind(undefined, lookup),
    match: (url) => addressOf(url, mounted),
    // The router throws here and in `cacheKey`, its two synchronous facades: a view
    // draws a link synchronously, and an address its types allowed that the tree or a
    // schema still refused is a bug of the app's.
    href: hrefIn.bind(undefined, lookup),
  } satisfies Omit<RouteTree, keyof MountedTree>)
  Object.freeze(result)
  return result
}
