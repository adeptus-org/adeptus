import { Array as Arr, Boolean as Bool, Match as Matching, Option, Record as Rec } from "effect"
import type { RouteId } from "../Ids"
import { InvalidTree } from "../errors"
import { addressOf } from "./Address"
import { hrefIn, hrefResultIn, linkIn } from "./Links"
import { MountedTree, RouteDescriptor } from "./Mount"
import { flatten } from "./Nodes"
import { paramName } from "./Selection"
import type { AnyRoute, MountedRoute } from "./Shapes"
import type { SearchSchema } from "./Schemas"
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

/** Match the spelling of URL.pathname, without escaping existing percent escapes or
 * changing a parameter's name. The declared path still names the route. */
const pathnameOf = (path: string) =>
  path
    .split("/")
    .map((part) => (part.startsWith(":") ? part : part.replace(/[^\x21-\x7e]+/gu, encodeURIComponent)))
    .join("/")

/** The URLs a page's path claims, whatever its params are named: `/projects/:`. */
const patternOf = (path: string): string =>
  path
    .split("/")
    .map((part) => Option.match(paramName(part), { onNone: () => part, onSome: () => ":" }))
    .join("/")

interface SearchLevel {
  readonly id: RouteId
  readonly schema: SearchSchema
}

/** Search is shared by the whole URL. A repeated name must reuse the field
 * codec: different transforms can share the same Type and encode differently. */
const withSearch = (above: ReadonlyArray<SearchLevel>, route: AnyRoute, id: RouteId): ReadonlyArray<SearchLevel> => {
  if (!route.search) return above
  for (const [field, codec] of Object.entries(route.search.fields)) {
    const other = above.find(({ schema }) =>
      Option.exists(Rec.get(schema.fields, field), (known) => known.ast !== codec.ast),
    )
    if (other)
      throw new InvalidTree({
        collisions: [],
        params: [],
        repeated: [],
        search: { field, layout: other.id, route: id },
      })
  }
  return [...above, { id, schema: route.search }]
}

/** Each descriptor keeps its own search schema for matching. Its link encoder
 * also sees the schemas of the layouts at this particular mount. */
const mountedIn = (
  entries: ReadonlyArray<TreeEntry>,
  prefix: string,
  above: ReadonlyArray<SearchLevel> = [],
): ReadonlyArray<MountedRoute> =>
  entries.map((entry) => {
    const declared = joined(prefix, entry.path)
    const path = pathnameOf(declared)
    const page = (route: AnyRoute, layouts: ReadonlyArray<SearchLevel>) => {
      const id = route.id ?? declared
      return RouteDescriptor.mountAt(route, {
        id,
        path,
        role: "Page",
        children: [],
        search: withSearch(layouts, route, id).map((level) => level.schema),
      })
    }
    if ("route" in entry) return page(entry.route, above)
    const id = entry.layout.id ?? `layout:${declared}`
    const layouts = withSearch(above, entry.layout, id)
    const index = entry.index == null ? [] : [page(entry.index, layouts)]
    return RouteDescriptor.mountAt(entry.layout, {
      id,
      path,
      role: "Layout",
      children: [...index, ...mountedIn(entry.children ?? [], declared, layouts)],
      search: layouts.map((level) => level.schema),
    })
  })

/** What is wrong with a tree, if anything: two pages that claim the same URLs, a path
 * whose params are not its route's, a route mounted twice. */
const problemsOf = (placed: ReadonlyArray<MountedRoute>) => {
  const pages = placed.filter((one) => one.role === "Page")
  const byPattern = Arr.groupBy(pages, (one) => patternOf(one.path))
  const collisions = Object.values(byPattern)
    .filter((same) => same.length > 1)
    .map((same) => ({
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
  // Two different placements may refer to the same descriptor even when their IDs differ.
  const seen = new Set<AnyRoute>()
  const repeated = Arr.dedupe(
    placed.flatMap(({ descriptor, id }) => {
      const duplicate = seen.has(descriptor)
      seen.add(descriptor)
      return Bool.match(duplicate, { onTrue: () => [id], onFalse: () => [] })
    }),
  )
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
 * The tree's link builders accept one `search` object with the fields of the
 * route and all its enclosing layouts. A shared field must reuse the same
 * codec. Each level still reads only its own fields. A descriptor on its own
 * cannot know its enclosing layouts: use `Route.redirect(routes.href(...))`
 * when a redirect needs their fields.
 *
 * @example
 * ```ts
 * import { Route } from "@adeptus/core"
 * import { Effect, Schema } from "effect"
 *
 * const home = Route.define({ load: () => Effect.succeed({ title: "Projects" }) })
 * const projectLayout = Route.define({
 *   params: Schema.Struct({ id: Schema.String }),
 *   load: ({ params }) => Effect.succeed({ id: params.id }),
 * })
 * const project = Route.define({ params: Schema.Struct({ id: Schema.String }) })
 * const projectEdit = Route.define({ params: Schema.Struct({ id: Schema.String }) })
 *
 * export const routes = Route.tree([
 *   { path: "/", route: home },
 *   { path: "/projects/:id", layout: projectLayout, index: project, children: [{ path: "edit", route: projectEdit }] },
 * ])
 *
 * routes.href(projectEdit, { id: "adeptus" }) // "/projects/adeptus/edit"
 * ```
 *
 * @since 0.1.0
 * @category Routing
 */
export function tree<const Entries extends ReadonlyArray<TreeEntry>>(
  entries: Entries & ValidEntries<Entries>,
): RouteTree<RoutesOf<Entries>, ServicesIn<Entries>, ReadServicesIn<Entries>, LayoutsIn<Entries>>
export function tree(entries: ReadonlyArray<TreeEntry>): RouteTree {
  const mounted = Object.freeze(mountedIn(entries, ""))
  const nodes = flatten(mounted)
  const problems = problemsOf(nodes)
  if (problems.collisions.length + problems.params.length + problems.repeated.length > 0)
    throw new InvalidTree(problems)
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
