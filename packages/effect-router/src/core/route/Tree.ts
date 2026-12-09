import { Array as Arr, Boolean as Bool, Effect, Match as Matching, Option, Result } from "effect"
import { InvalidTree, RouteNotMounted } from "../errors"
import type { HrefBuilder, HrefError } from "./Href"
import type { AnyRoute, GivesOf, MountedRoute, ParamsOf, ReadServicesOf, SearchOf, ServicesOf } from "./Shapes"
import type { InvalidRouteParams, InvalidSearch } from "../errors"
import { addressOf } from "./Address"
import { MountedTree, RouteDescriptor, nodeOf } from "./Mount"
import { paramName } from "./Selection"

/** A route at a path: absolute at the top of the tree, relative to its layout under one. */
export interface RouteEntry {
  readonly path: string
  readonly route: AnyRoute
}

/** A layout at a path, holding the routes under it: its `index` at its own path, and
 * its `children` at theirs, relative to it. Keep at least one branch field in the
 * type of a reusable entry. An explicitly empty branch can use `children: []`. */
export interface LayoutEntry {
  readonly path: string
  readonly layout: AnyRoute
  readonly index?: AnyRoute
  readonly children?: ReadonlyArray<TreeEntry>
}

export type TreeEntry = RouteEntry | LayoutEntry

type IndexOfEntry<E> = "index" extends keyof E ? Extract<E["index"], AnyRoute> : never
type ChildOfEntry<E> = "children" extends keyof E ? Extract<E["children"], ReadonlyArray<TreeEntry>>[number] : never

type EntryRoutes<E> = E extends RouteEntry ? E["route"]
  : E extends LayoutEntry ? LayoutEntry extends E ? AnyRoute : E["layout"] | IndexOfEntry<E> | EntryRoutes<ChildOfEntry<E>>
  : never

/** Every route of a tree's entries, its layouts and the routes under them included. */
export type RoutesOf<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryRoutes<Entries[number]>, AnyRoute>

type EntryLayouts<E> = E extends LayoutEntry
  ? LayoutEntry extends E ? AnyRoute : E["layout"] | EntryLayouts<ChildOfEntry<E>>
  : never

/** The routes a tree's entries mount as layouts. */
export type LayoutsIn<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryLayouts<Entries[number]>, AnyRoute>

/** A route as the tree holds it around others: the router's types read its layouts
 * on screen by this mark (`LayoutsOf`), and nothing else does. Types only. */
export type AsLayout<L extends AnyRoute> = L & { readonly "~layout": true }

type Field<Rt, Kind extends "services" | "reads"> = Kind extends "services" ? ServicesOf<Rt> : ReadServicesOf<Rt>
type EntryNeeds<E, Kind extends "services" | "reads"> = E extends { readonly route: infer R } ? Field<R, Kind>
  : E extends { readonly layout: infer L } ? unknown extends Field<L, Kind> ? unknown :
      | Field<L, Kind>
      | Exclude<Field<IndexOfEntry<E>, Kind> | EntryNeeds<ChildOfEntry<E>, Kind>, GivesOf<L>>
  : never

/** What the app provides for a tree: what every route of it needs, but what a layout's
 * guards give the routes under it. */
export type ServicesIn<Entries extends ReadonlyArray<TreeEntry>> = EntryNeeds<Entries[number], "services">
/** What reading a tree needs: the same, without what only actions use. */
export type ReadServicesIn<Entries extends ReadonlyArray<TreeEntry>> = EntryNeeds<Entries[number], "reads">

type ParamName<Part extends string> = Part extends `:${infer Key}` ? Key : never
type PathKeys<Path extends string> = Path extends `${infer First}/${infer Rest}` ? ParamName<First> | PathKeys<Rest>
  : ParamName<Path>
/** A path under a prefix: a child's, relative to its layout's. */
type Join<Prefix extends string, Path extends string> = Path extends "" ? Prefix
  : Prefix extends "" ? Path
  : Prefix extends "/" ? `/${Path}`
  : `${Prefix}/${Path}`

/** Unknown when the path's params are the route's; otherwise what says they are not. */
type ParamsAt<Path extends string, Rt> = string extends Path | keyof ParamsOf<Rt> ? unknown
  : [Exclude<PathKeys<Path>, keyof ParamsOf<Rt>> | Exclude<keyof ParamsOf<Rt>, PathKeys<Path>>] extends [never] ? unknown
  : { readonly "the params of its path are not the route's": { readonly path: Path; readonly path_params: PathKeys<Path>; readonly route_params: keyof ParamsOf<Rt> } }

type ValidEntry<E, Prefix extends string> = E extends { readonly path: infer P extends string; readonly route: infer R } ?
  E & { readonly route: R & ParamsAt<Join<Prefix, P>, R> }
  : E extends { readonly path: infer P extends string; readonly layout: infer L } ?
      & E
      & { readonly layout: L & ParamsAt<Join<Prefix, P>, L> }
      & (Extract<"index" | "children", keyof E> extends never ? { readonly "a layout must declare its index or children": true } : unknown)
      & (E extends { readonly index: infer I } ? { readonly index: I & ParamsAt<Join<Prefix, P>, I> } : unknown)
      & (E extends { readonly children: infer C } ? { readonly children: ValidEntries<C, Join<Prefix, P>> } : unknown)
  : E

/** The entries, each route checked against the path it is mounted at, its layouts'
 * included: a param of the path the route's schema does not name, or one it names
 * that the path does not have, does not compile. */
export type ValidEntries<Entries, Prefix extends string = ""> = { readonly [K in keyof Entries]: ValidEntry<Entries[K], Prefix> }

/**
 * The app's routes, each at its path: what the router matches, loads and links. One
 * value for the client and the server, made once. Its types say what each route of
 * it is (`Routes`), what it asks of the app (`Services`) and what reading it does
 * (`Reads`).
 */
export interface RouteTree<Routes extends AnyRoute = AnyRoute, Services = unknown, Reads = unknown, Layouts extends AnyRoute = AnyRoute> extends MountedTree {
  readonly _tag: "RouteTree"
  /** A route's address in this tree, from its params and `{ search }`. Synchronous,
   * since a view calls it as it draws: it throws what `hrefResult` says, a route this
   * tree does not mount (`RouteNotMounted`) included. */
  readonly href: HrefBuilder<Routes, string>
  /** The same as a Result, for code that is not an Effect and will not throw. */
  readonly hrefResult: HrefBuilder<Routes, Result.Result<string, HrefError>>
  /** The same as an Effect, its failure typed, also for asynchronous codecs. */
  readonly link: HrefBuilder<Routes, Effect.Effect<string, HrefError>>
  /** Where an address leads in this tree, typed by its routes: nowhere (`NotFound`),
   * to a route whose params or query do not decode (`Invalid`), or to a page with its
   * params and query decoded (`Matched`), under its layouts. Only the routes'
   * schemas run, asynchronous codecs included: no guard, no load, no fetcher, no
   * history, store or session. */
  readonly match: (url: URL) => Effect.Effect<TreeMatch<Routes, Layouts>>
  /** Types only. */
  readonly "~types"?: { readonly routes: Routes; readonly services: Services; readonly reads: Reads; readonly layouts: Layouts }
}

/** A route an address goes through, its params and query decoded by its schemas. */
export type LayoutMatch<R> = R extends AnyRoute ? {
    readonly routeId: R["id"]
    readonly route: R
    readonly params: ParamsOf<R>
    readonly search: SearchOf<R>
  }
  : never

/** An address a page of the tree takes, its params and query decoded, under the
 * layouts it goes through (outermost first). Told apart by `routeId`. */
export type Matched<Routes, Layouts> = Routes extends AnyRoute ? LayoutMatch<Routes> & {
    readonly _tag: "Matched"
    readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
  }
  : never

/** An address a route of the tree takes, but whose params or query its schemas do
 * not decode: the first that does not, a layout's or the page's, says why. */
export interface InvalidAddress<Routes extends AnyRoute, Layouts> {
  readonly _tag: "Invalid"
  readonly routeId: Routes["id"]
  readonly route: Routes
  /** The layouts above it whose addresses did decode. */
  readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
  readonly error: InvalidRouteParams | InvalidSearch
}

/** An address no route of the tree takes. */
export interface UnknownAddress {
  readonly _tag: "NotFound"
}

/** Where an address leads in a tree (`tree.match`): nowhere, to a route whose
 * address does not decode, or to a page with its params and query typed by it. */
export type TreeMatch<Routes extends AnyRoute, Layouts extends AnyRoute> =
  | UnknownAddress
  | InvalidAddress<Routes | Layouts, Layouts>
  | Matched<Routes, Layouts>

/** Every route of a tree, by its types. */
export type RoutesOfTree<T> = T extends RouteTree<infer Routes, infer _S, infer _R, infer _L> ? Routes : never
/** What a tree asks of the app. */
export type ServicesOfTree<T> = T extends RouteTree<infer _Routes, infer S, infer _R, infer _L> ? S : never
/** What reading a tree asks of the app. */
export type ReadServicesOfTree<T> = T extends RouteTree<infer _Routes, infer _S, infer R, infer _L> ? R : never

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

/** The descriptor identity is checked before its own address encoder runs. */
export const linkIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): Effect.Effect<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Effect.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.link(...args),
  })

const hrefResultIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): Result.Result<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Result.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.hrefResult(...args),
  })

export const hrefIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): string =>
  Result.getOrThrow(hrefResultIn(tree, route, ...args))

/** The intents declared more than once on one branch (by a route and by one under
 * it), each with the ids of the routes that declare it, outermost first. */
export function sharedIntents(
  routes: ReadonlyArray<MountedRoute>,
  above: ReadonlyArray<MountedRoute> = [],
): ReadonlyArray<{ readonly intent: string; readonly routeIds: ReadonlyArray<string> }> {
  return routes.flatMap((route) => {
    const own = Object.keys(route.actionsOf).flatMap((intent) =>
      Arr.match(above.filter((layout) => Object.hasOwn(layout.actionsOf, intent)), {
        onEmpty: () => [],
        onNonEmpty: (declaring) => [{ intent, routeIds: [...declaring, route].map((one) => one.id) }],
      }))
    return [...own, ...sharedIntents(route.children, [...above, route])]
  })
}

/** Every route of the tree, layouts and children included. */
export function flatten(routes: ReadonlyArray<MountedRoute>): ReadonlyArray<MountedRoute> {
  return routes.flatMap((route) => [route, ...flatten(route.children)])
}

/** A public screen and a view table discriminate their routes by these ids. */
export const sharedRouteIds = (nodes: ReadonlyArray<MountedRoute>): ReadonlyArray<string> =>
  Object.values(Arr.groupBy(nodes, (node) => node.id)).filter((same) => same.length > 1).map((same) => same[0].id)
