import type { Effect, Result } from "effect"
import type { InvalidRouteParams, InvalidSearch } from "../errors"
import type { HrefBuilder, HrefError } from "./Href"
import type { MountedTree } from "./Mount"
import type { AnyRoute, GivesOf, IdOf, LevelServicesOf, ParamsOf, ReadServicesOf, SearchOf, ServicesOf } from "./Shapes"

// What a tree of routes is, as the types see it: its entries, the routes and layouts
// in it, what they need of the app, the paths checked against the params, and what an
// address matches in it.

/** A route at a path: absolute at the top of the tree, relative to its layout under one.
 *
 * @since 0.1.0
 * @category Routing
 */
export interface RouteEntry {
  readonly path: string
  readonly route: AnyRoute
}

/** A layout at a path, holding the routes under it: its `index` at its own path, and
 * its `children` at theirs, relative to it. Keep at least one branch field in the
 * type of a reusable entry. An explicitly empty branch can use `children: []`.
 *
 * @since 0.1.0
 * @category Routing
 */
export interface LayoutEntry {
  readonly path: string
  readonly layout: AnyRoute
  readonly index?: AnyRoute
  readonly children?: ReadonlyArray<TreeEntry>
}

/** An entry of a tree (`Route.tree`): a route at a path, or a layout with the
 * routes under it.
 *
 * @since 0.1.0
 * @category Routing
 */
export type TreeEntry = RouteEntry | LayoutEntry

type IndexOfEntry<E> = "index" extends keyof E ? Extract<E["index"], AnyRoute> : never
type ChildOfEntry<E> = "children" extends keyof E ? Extract<E["children"], ReadonlyArray<TreeEntry>>[number] : never

/**
 * A route as its tree holds it, marked with the services its place gives it: what the
 * Layers above it provide and what its own Layer provides.
 * What the views of its page may use without the app providing it (`GivenAt`). Types
 * only, as `AsLayout`: the route itself is unchanged, and one not marked is given
 * nothing. Contravariant: a route given more goes where one given less is expected,
 * never the other way.
 *
 * @since 0.1.0
 * @category Routing
 */
export type Given<R, G, Needs = LevelServicesOf<R>> = R & {
  readonly "~given"?: (given: G) => void
  readonly "~branchNeeds"?: () => Needs
}

type DeclaredGiven<R> = R extends unknown
  ? "~given" extends keyof R
    ? R extends { readonly "~given"?: (given: infer G) => void }
      ? G
      : never
    : never
  : never
type MissingGiven<R, Possible> = R extends unknown ? Exclude<Possible, DeclaredGiven<R>> : never
type Named<Routes, Id> = Routes extends unknown ? (IdOf<Routes> extends Id ? Routes : never) : never
/** What a tree's routes of that id are given, in every place it mounts one: a route
 * of no tree, or one mounted where it is given less, is given the least of them.
 *
 * @since 0.1.0
 * @category Routing
 */
export type GivenAt<Routes, Id> =
  Named<Routes, Id> extends infer R
    ? [R] extends [never]
      ? never
      : Exclude<DeclaredGiven<R>, MissingGiven<R, DeclaredGiven<R>>>
    : never

/** A server action runs guards and builds Layers through its owner. Each level can
 * use what a parent gave, but a parent's own requirements stay visible. */
type BranchNeeds<R, Above, Needs> = Needs | Exclude<LevelServicesOf<R>, Above>
type Placed<R, Above, Needs, Search> = R extends unknown
  ? Given<R, Above | GivesOf<R>, BranchNeeds<R, Above, Needs>> &
      ([keyof Search] extends [never] ? {} : { readonly "~layoutSearch"?: () => Search })
  : never

/** A tree supplies the missing literal without changing the shared declaration. */
type At<R, Id extends string> = R extends { readonly id: undefined } ? R & { readonly "~mountedId"?: Id } : R

/** A layout can draw its ready view only on a complete server-renderable
 * path to a leaf. A client-only layout also blocks every child below it. */
type HasDocument<E> = E extends RouteEntry
  ? CanRender<E["route"]>
  : E extends LayoutEntry
    ? LayoutEntry extends E
      ? true
      : CanRender<E["layout"]> extends true
        ? CanRender<IndexOfEntry<E>> | HasDocument<ChildOfEntry<E>>
        : false
    : never
type LayoutViewPolicy<E> = true extends HasDocument<E> ? {} : { readonly "~clientView"?: true }

/** IDs whose ready view and head can run in a document, including shared layouts. */
export type ServerViewIds<Routes> = Routes extends AnyRoute
  ? "~clientView" extends keyof Routes
    ? never
    : CanRender<Routes> extends true
      ? IdOf<Routes>
      : never
  : never

type EntryRoutes<E, Above = never, Needs = never, Search = {}, Prefix extends string = ""> = E extends RouteEntry
  ? Placed<At<E["route"], Join<Prefix, E["path"]>>, Above, Needs, Search>
  : E extends LayoutEntry
    ? LayoutEntry extends E
      ? AnyRoute
      : Join<Prefix, E["path"]> extends infer Path extends string
        ? LayoutViewPolicy<E> &
            (
              | Placed<At<E["layout"], `layout:${Path}`>, Above, Needs, Search>
              | Placed<
                  At<IndexOfEntry<E>, Path>,
                  Above | GivesOf<E["layout"]>,
                  BranchNeeds<E["layout"], Above, Needs>,
                  Search & SearchOf<E["layout"]>
                >
              | EntryRoutes<
                  ChildOfEntry<E>,
                  Above | GivesOf<E["layout"]>,
                  BranchNeeds<E["layout"], Above, Needs>,
                  Search & SearchOf<E["layout"]>,
                  Path
                >
            )
        : never
    : never

/** Every route of a tree's entries, its layouts and the routes under them included.
 *
 * @since 0.1.0
 * @category Routing
 */
export type RoutesOf<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryRoutes<Entries[number]>, AnyRoute>

type EntryLayouts<E, Prefix extends string = ""> = E extends LayoutEntry
  ? LayoutEntry extends E
    ? AnyRoute
    : At<E["layout"], `layout:${Join<Prefix, E["path"]>}`> | EntryLayouts<ChildOfEntry<E>, Join<Prefix, E["path"]>>
  : never

/** The routes a tree's entries mount as layouts. */
export type LayoutsIn<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryLayouts<Entries[number]>, AnyRoute>

/** A route as the tree holds it around others: the router's types read its layouts
 * on screen by this mark (`LayoutsOf`), and nothing else does. Types only. */
export type AsLayout<L extends AnyRoute> = L & { readonly "~layout": true }

type EntryNeeds<E> = E extends { readonly route: infer R }
  ? ServicesOf<R>
  : E extends { readonly layout: infer L }
    ? unknown extends ServicesOf<L>
      ? unknown
      : ServicesOf<L> | Exclude<ServicesOf<IndexOfEntry<E>> | EntryNeeds<ChildOfEntry<E>>, GivesOf<L>>
    : never

/** A handler runs guards and builds Layers on every branch. Only a complete branch of public
 * contracts can also run its loads and resources. Carry those needs to the leaf. */
type CanRender<R> = [R] extends [{ readonly "~types": { readonly server: false } }] ? false : true
type LeafReads<R, Given, Loads> = R extends AnyRoute
  ? Exclude<LevelServicesOf<R>, Given> | (CanRender<R> extends true ? Loads | Exclude<ReadServicesOf<R>, Given> : never)
  : never
type ServerNeeds<E, Given = never, Loads = never, Enabled extends boolean = true> = E extends RouteEntry
  ? Enabled extends true
    ? LeafReads<E["route"], Given, Loads>
    : Exclude<LevelServicesOf<E["route"]>, Given>
  : E extends LayoutEntry
    ? LayoutEntry extends E
      ? unknown
      : | Exclude<LevelServicesOf<E["layout"]>, Given>
        | ServerNeeds<
            { path: ""; route: IndexOfEntry<E> } | ChildOfEntry<E>,
            Given | GivesOf<E["layout"]>,
            Loads | Exclude<ReadServicesOf<E["layout"]>, Given>,
            Enabled extends true ? CanRender<E["layout"]> : false
          >
    : never

/** Services the application must supply after accounting for branch Layers.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ServicesIn<Entries extends ReadonlyArray<TreeEntry>> = EntryNeeds<Entries[number]>
/** Guards, Layers and the data services for server-renderable branches.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ReadServicesIn<Entries extends ReadonlyArray<TreeEntry>> = ServerNeeds<Entries[number]>

type ParamName<Part extends string> = Part extends `:${infer Key}` ? Key : never
type PathKeys<Path extends string> = Path extends `${infer First}/${infer Rest}`
  ? ParamName<First> | PathKeys<Rest>
  : ParamName<Path>
/** A path under a prefix: a child's, relative to its layout's. */
type Join<Prefix extends string, Path extends string> = Path extends ""
  ? Prefix
  : Prefix extends ""
    ? Path
    : Prefix extends "/"
      ? `/${Path}`
      : `${Prefix}/${Path}`

/** Unknown when the path's params are the route's; otherwise what says they are not. */
export type ParamsAt<Path extends string, Rt> = string extends Path | keyof ParamsOf<Rt>
  ? unknown
  : [Exclude<PathKeys<Path>, keyof ParamsOf<Rt>> | Exclude<keyof ParamsOf<Rt>, PathKeys<Path>>] extends [never]
    ? unknown
    : {
        readonly "the params of its path are not the route's": {
          readonly path: Path
          readonly path_params: PathKeys<Path>
          readonly route_params: keyof ParamsOf<Rt>
        }
      }

type ValidEntry<E, Prefix extends string> = E extends { readonly path: infer P extends string; readonly route: infer R }
  ? E & { readonly route: R & ParamsAt<Join<Prefix, P>, R> }
  : E extends { readonly path: infer P extends string; readonly layout: infer L }
    ? E & { readonly layout: L & ParamsAt<Join<Prefix, P>, L> } & (Extract<"index" | "children", keyof E> extends never
          ? { readonly "a layout must declare its index or children": true }
          : unknown) &
        (E extends { readonly index: infer I } ? { readonly index: I & ParamsAt<Join<Prefix, P>, I> } : unknown) &
        (E extends { readonly children: infer C } ? { readonly children: ValidEntries<C, Join<Prefix, P>> } : unknown)
    : E

/** The entries, each route checked against the path it is mounted at, its layouts'
 * included: a param of the path the route's schema does not name, or one it names
 * that the path does not have, does not compile.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ValidEntries<Entries, Prefix extends string = ""> = {
  readonly [K in keyof Entries]: ValidEntry<Entries[K], Prefix>
}

/**
 * The app's routes, each at its path: what the router matches, loads and links. One
 * value for the client and the server, made once. Its types say what each route of
 * it is (`Routes`), what it asks of the app (`Services`) and what reading it does
 * (`Reads`).
 *
 * @since 0.1.0
 * @category Routing
 */
export interface RouteTree<
  Routes extends AnyRoute = AnyRoute,
  Services = unknown,
  Reads = unknown,
  Layouts extends AnyRoute = AnyRoute,
> extends MountedTree {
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
  readonly "~types"?: {
    readonly routes: Routes
    readonly services: Services
    readonly reads: Reads
    readonly layouts: Layouts
  }
}

/** A route an address goes through, its params and query decoded by its schemas.
 *
 * @since 0.1.0
 * @category Routing
 */
export type LayoutMatch<R> = R extends AnyRoute
  ? {
      readonly routeId: IdOf<R>
      readonly route: R
      readonly params: ParamsOf<R>
      readonly search: SearchOf<R>
    }
  : never

/** An address a page of the tree takes, its params and query decoded, under the
 * layouts it goes through (outermost first). Told apart by `routeId`.
 *
 * @since 0.1.0
 * @category Routing
 */
export type Matched<Routes, Layouts> = Routes extends AnyRoute
  ? LayoutMatch<Routes> & {
      readonly _tag: "Matched"
      readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
    }
  : never

/** An address a route of the tree takes, but whose params or query its schemas do
 * not decode: the first that does not, a layout's or the page's, says why.
 *
 * @since 0.1.0
 * @category Routing
 */
export interface InvalidAddress<Routes extends AnyRoute, Layouts> {
  readonly _tag: "Invalid"
  readonly routeId: IdOf<Routes>
  readonly route: Routes
  /** The layouts above it whose addresses did decode. */
  readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
  readonly error: InvalidRouteParams | InvalidSearch
}

/** An address no route of the tree takes.
 *
 * @since 0.1.0
 * @category Routing
 */
export interface UnknownAddress {
  readonly _tag: "NotFound"
}

/** Where an address leads in a tree (`tree.match`): nowhere, to a route whose
 * address does not decode, or to a page with its params and query typed by it.
 *
 * @since 0.1.0
 * @category Routing
 */
export type TreeMatch<Routes extends AnyRoute, Layouts extends AnyRoute> =
  | UnknownAddress
  | InvalidAddress<Routes | Layouts, Layouts>
  | Matched<Routes, Layouts>

/** Every route of a tree, by its types.
 *
 * @since 0.1.0
 * @category Routing
 */
export type RoutesOfTree<T> = T extends RouteTree<infer Routes, infer _S, infer _R, infer _L> ? Routes : never
/** What a tree asks of the app.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ServicesOfTree<T> = T extends RouteTree<infer _Routes, infer S, infer _R, infer _L> ? S : never
/** What reading a tree asks of the app.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ReadServicesOfTree<T> = T extends RouteTree<infer _Routes, infer _S, infer R, infer _L> ? R : never
