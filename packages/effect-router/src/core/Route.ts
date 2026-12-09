import { Boolean as Bool, Duration, Effect, Match as Matching, Option, Predicate, Result, Schema, Scope } from "effect"
import type { Types } from "effect"
import type { RouteId } from "./Ids"
import { synchronousResult } from "./synchronous"
import type { CacheKey, Codec } from "./Store"
import { dataKeyOfMatch, key as schemaKey, routeKey } from "./CacheKey"
import { AsyncQueryKey, HrefEncoderError, InvalidQueryArgs, InvalidRouteParams, InvalidSearch, LoadError, QueryKeyDefect, RouteNotMounted } from "./errors"
import * as Query from "./Query"
import { isRouteQuery, query } from "./RouteQuery"
import type { AnyRouteQuery, RouteQuery } from "./RouteQuery"
import { buildAction, type Actions, type ActionBuilder, type ActionsFor, type ActionServices } from "./route/Actions"
import { encoder, Values } from "./route/Address"
import { guard, redirect, type AnyGuard, type GuardError, type Guards, type GuardsGive, type GuardsNeed } from "./route/Guards"
import { tree } from "./route/Tree"
import { RouteDescriptor, type MountRole } from "./route/Mount"
import type { Cache } from "./Cache"
import type { Loads } from "./Loads"

export { ActionFields, ActionStatus, FormFields, contractOf, formContractOf, formFields, prepareFormAction } from "./route/Actions"
export type { ActionBuilder, ActionErrorOf, ActionFailureOf, ActionInput, ActionResultOf, ActionSpec, Actions, ActionsOf, BuiltAction, FormContract, IntentOf } from "./route/Actions"
export { CurrentTree, Redirect, guard, runGuards } from "./route/Guards"
export type { AnyGuard, Guard, GuardContext, GuardOutcome, GuardedRoute, Guards } from "./route/Guards"
export { Values, addressChain, isDecoded, match, matchChain } from "./route/Address"
export type { Chain, DecodedMatch, InvalidMatch, Match } from "./route/Address"
export { rank, selectRoute } from "./route/Selection"
export { flatten, hrefIn, linkIn, sharedIntents, sharedRouteIds } from "./route/Tree"
export { nodeOf, rootsOf } from "./route/Mount"
export type {
  AsLayout, InvalidAddress, LayoutEntry, LayoutMatch, LayoutsIn, Matched, ReadServicesIn, ReadServicesOfTree,
  RouteEntry, RouteTree, RoutesOf, RoutesOfTree, ServicesIn, ServicesOfTree, TreeEntry, TreeMatch, UnknownAddress, ValidEntries,
} from "./route/Tree"

export interface LoadContext<Params extends Values = Values, Search extends Values = Values> {
  readonly params: Params
  /** The query, decoded with the route's `search` schema: `{}` without one. */
  readonly search: Search
  readonly url: URL
  /** The load's own: aborted when the load ends, and when it is interrupted (the
   * router stops, the session changes). A load is shared by every navigation that
   * asks for the same route and params, so a navigation that is replaced does
   * not abort it: the result still goes to the cache. The load also runs in a Scope
   * of its own, closed when it ends: what it acquires is released then. */
  readonly signal: AbortSignal
  /** The body of a submitted form (POST). A GET form puts its fields in `url`. */
  readonly formData?: FormData | null
  /** For `fetch(url, { cache })`: `no-cache` when the router loads it again behind
   * what it shows, so the browser's HTTP cache asks the server (a conditional
   * request with the ETag, a 304 when nothing changed) instead of answering with
   * the copy that is stale. `default` otherwise. */
  readonly cache?: RequestCache
  /** Hands the router the response, for a route with `freshness: "http"`: its
   * `Cache-Control` and `Age` decide how long the data is fresh. */
  readonly respond?: (response: Response | Headers) => void
}

/** Where a failed load is shown: on the link that started it (`origin`), which
 * keeps the user where they are, or on the page it leads to (`destination`). */
export const ErrorPlacement = Schema.Literals(["origin", "destination"])
export type ErrorPlacement = typeof ErrorPlacement.Type

/** When the URL moves. `when-ready` waits for the loader (the deferred commit);
 * `immediate` moves it at once and shows the route's loading screen meanwhile.
 * Back, Forward and reload cannot be held, and always wait for the data before
 * they draw, so the scroll position is put back on the page as it will be. */
export const CommitWhen = Schema.Literals(["when-ready", "immediate"])
export type CommitWhen = typeof CommitWhen.Type

// Resources -------------------------------------------------------------------

/** Data a screen can be drawn without: each starts as soon as its route's data is
 * here, and arrives by itself. The keys are the app's. Each is a query's entry
 * (`Route.query(NotesOf, { … })`): shared by every screen and route that reads it,
 * made old by the query's `invalidate`, kept and shipped with its schemas. Something
 * asynchronous and the client's alone is a query whose Layer only the client has, or
 * the view's own work. */
export type Resource = AnyRouteQuery
export type Resources = Readonly<Record<string, Resource>>

/** A resource's state, as a schema, over the schema of its value: its error decodes
 * as a `LoadError`, whose expected error is `unknown`. */
export const ResourceState = <A extends Schema.Top>(value: A) =>
  Schema.Union([
    Schema.TaggedStruct("Loading", {}),
    Schema.TaggedStruct("Ready", { value }),
    Schema.TaggedStruct("Failed", { error: LoadError }),
  ])
/** The schema's type, typed by the resource: its value `A`, its loader's error `E`
 * (which no schema of the router's can know). */
export type ResourceState<A, E> =
  | typeof ResourceLoading.Type
  | { readonly _tag: "Ready"; readonly value: A }
  | { readonly _tag: "Failed"; readonly error: LoadError<E> }
const ResourceLoading = Schema.TaggedStruct("Loading", {})

export type ResourceStates<Res> = {
  readonly [K in keyof Res]: Res[K] extends RouteQuery<infer A, infer E, infer _R> ? ResourceState<A, E> : never
}

type ResourceServices<Res> = Res[keyof Res] extends infer T ? T extends RouteQuery<infer _A, infer _E, infer R> ? R
  : never
  : never

// Persist ---------------------------------------------------------------------

/** `persist: true` keeps the route's data, and its resources, in the history entry
 * too, each encoded with its own query's `success`: a load of its own (an Effect) is
 * not kept. A reload of the page, or a traversal into a fresh document, then draws
 * what the entry holds at once and loads it again behind it (stale-while-revalidate).
 * A value that cannot be encoded, does not fit the browser's limit, or no longer
 * decodes is dropped, and the page loads as it would without it. The entry is this
 * one's: another tab, or a link to the same address, starts from the network. */
export type Persist = boolean

/** How a link to an address is doing, for the view that shows it. */
export const LinkStatus = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Loading", {}),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type LinkStatus = typeof LinkStatus.Type


// Options -----------------------------------------------------------------------

/** How long a route's data is fresh: its `staleTime`, or what its response's
 * `Cache-Control` says. */
export const FreshnessMode = Schema.Literals(["staleTime", "http"])
export type FreshnessMode = typeof FreshnessMode.Type

/** Where a route's data comes from, and what says what it is and how long it is
 * fresh: its `load`, which returns either an Effect of its own (with the route's key,
 * tags and timing) or a query's entry (`Route.query`), whose cache says all three, so
 * the route says none of them.
 *
 * The function itself must do nothing but say which: the router calls it to learn
 * whether an address reads a query's entry before it loads anything, and calls it
 * again to load. The work goes inside the Effect it returns (`Effect.suspend`,
 * `Effect.gen`), never in its body. */
type DataSource<Params extends Values, Search extends Values, Data, E, R> =
  | {
    readonly load: (context: LoadContext<Params, Search>) => Effect.Effect<Data, E, R>
    /** A shared data contract. Routes and external writers sharing this entry use the same schema. */
    readonly dataSchema?: Schema.Codec<NoInfer<Data>, unknown>
    /** What the data is, as a key of the store: the thing it is, not the
     * address it was loaded at (`project:42`). Routes that give one key share one
     * value, so a change seen on one is what Back finds on the other. Defaults to
     * the route's id with the path and the query. Each resource is kept under this
     * key and its own name. */
    readonly key?: (context: { readonly params: Params; readonly search: Search; readonly url: URL }) => string
    /** Names this data answers to, besides its key, for an action's `invalidates`
     * (a list of projects: `projects`). */
    readonly tags?: (context: { readonly params: Params; readonly search: Search; readonly data: Data }) => ReadonlyArray<string>
    /** How long a loaded result (and each resource) is fresh. A stale one is shown at
     * once and loaded again behind it. Defaults to 30 seconds. */
    readonly staleTime?: Duration.Input
    /** `staleTime` (the default) or `http`: how long the data is fresh, and how long it
     * may then be drawn while it loads again, are what the response's `Cache-Control`
     * says (handed to `respond`). A response that says nothing falls back to `staleTime`. */
    readonly freshness?: FreshnessMode
  }
  | {
    /** The data, read from a query (its entry in the store): `({ params }) => Route.query(ProjectById, { id: params.id })`,
     * a description of which entry an address reads. The router asks it before any
     * load (to key the data, share one fetch, ship it from a server), so it runs
     * nothing: `Route.query` only builds the pair. */
    readonly load: (context: LoadContext<Params, Search>) => RouteQuery<Data, E, R>
    readonly dataSchema?: never
    readonly key?: never
    readonly tags?: never
    readonly staleTime?: never
    readonly freshness?: never
  }

type RouteOptions<
  Id extends string,
  Params extends Values,
  Search extends Values,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions = {},
  G extends Guards = [],
> = DataSource<Params, Search, Data, E, R> & {
  readonly id: Id
  /** Run in their order, before anything of the branch loads (its own data, its
   * children's, its resources, an action sent to it): see `Route.guard`. A layout's
   * guards stay passed while its children change, for one session and its params. */
  readonly guards?: G
  /** What changes this route's page can send, by name. */
  readonly actions?: (builder: ActionBuilder<Params, Data, Search>) => Acts & ActionsFor<NoInfer<Params>, NoInfer<Data>, NoInfer<Search>>
  readonly resources?: (context: { readonly data: Data; readonly params: Params; readonly search: Search }) => Res
  readonly persist?: Persist
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: E | GuardError<G[number]>) => ErrorPlacement)
}

type SegmentField = Schema.ConstraintCodec<unknown, string> & {
  readonly "~encoded.optionality": "required"
  readonly "~type.optionality": "required"
}

export interface ParamsSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string>>> {
  readonly fields: Readonly<Record<string, SegmentField>>
}

/** A query's fields, each a codec from its text in the URL (`Schema.NumberFromString`,
 * `Schema.optional(Schema.String)`). The first value of each name is decoded; names
 * the schema does not have are ignored. Like the params', it needs no services. */
export interface SearchSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string | undefined>>> {
  readonly fields: Readonly<Record<string, Schema.Top>>
}

type WithParams<
  S extends ParamsSchema,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, S["Type"], DecodedSearch<SS>, Data, E, R, Res, Acts, G>
  & {
    /** The params of the address it is mounted at, the layouts' above it included:
     * the app's tree checks that its path names these and no other. */
    readonly params: S
    /** The query's fields, typed: what the loader, the key, the actions and the views
     * receive, and what a link to it asks for. */
    readonly search?: SS
  }
type WithoutParams<
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, {}, DecodedSearch<SS>, Data, E, R, Res, Acts, G>
  & { readonly params?: never; readonly search?: SS }

export const runLoader = Symbol("runRouteLoader")
/** The resources declared by this descriptor. */
export const routeResources = Symbol("routeResources")

/** What a link takes for the query: nothing without a `search` schema, an optional
 * `{ search }` when every field of it is optional, a required one otherwise. */
type SearchOption<Search> = [keyof Search] extends [never] ? []
  : {} extends Search ? [options?: { readonly search?: Search }]
  : [options: { readonly search: Search }]

/** What a link to a route takes after the route: its params (none without a schema),
 * and its query. Typed by the route alone, wherever it is mounted. */
export type HrefArgs<Rt> = Rt extends unknown ? [keyof ParamsOf<Rt>] extends [never] ? SearchOption<SearchOf<Rt>>
    : [params: ParamsOf<Rt>, ...SearchOption<SearchOf<Rt>>]
  : never

/** A complete address for one known descriptor, distributed over a union of routes.
 * A generic helper can forward its own `HrefInput<R>` with `tree.href<R>(...input)`. */
export type HrefInput<R extends AnyRoute> = R extends { readonly "~types": unknown } ? readonly [route: R, ...args: HrefArgs<R>] : never

/** Each possible descriptor has to accept the supplied arguments. */
type RejectingRoutes<R, Args extends Array<unknown>> = R extends AnyRoute ? [R, ...Args] extends HrefInput<R> ? never : R : never

type CheckedHrefInput<Input extends [AnyRoute, ...Array<unknown>]> = Input extends [infer R, ...infer Args]
  ? [RejectingRoutes<R, Args>] extends [never] ? Input : never
  : never

/** A single descriptor gets contextual parameter and search types. A union may be
 * forwarded as complete tuples, or used directly with arguments valid for every route. */
export interface HrefBuilder<Routes extends AnyRoute, Out> {
  <R extends Routes>(...input: HrefInput<R>): Out
  <const Input extends [Routes, ...Array<unknown>]>(...input: Input & NoInfer<
    Types.IsUnion<Input[0]> extends true ? CheckedHrefInput<Input> : never
  >): Out
}

/** Why an address could not be built: a param or a query field the route's schema
 * would not encode, one that makes no path segment, or a route the tree does not mount. */
export type HrefError = InvalidRouteParams | InvalidSearch | HrefEncoderError | RouteNotMounted
/** Why a route's key could not be worked out synchronously. */
export type CacheKeyError = InvalidQueryArgs | AsyncQueryKey | QueryKeyDefect

type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {}
type DecodedSearch<SS extends SearchSchema | undefined> = SS extends SearchSchema ? SS["Type"] : {}

/** What every route has, whatever its params, data and errors: a descriptor of what an
 * address loads, with no address of its own. The app's tree (`Route.tree`) gives it its
 * path and its place. */
export interface AnyRoute extends RouteDescriptor {
  readonly id: RouteId
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly [routeResources]: MountedRoute["resourcesOf"]
}

/** A route mounted at a path of a tree, with the routes under it: what the router
 * matches, loads, guards and links. Made by `Route.tree`. */
export interface MountedRoute {
  readonly id: RouteId
  /** The route it mounts. */
  readonly dataSchema?: Codec
  readonly [dataKeyOfMatch]: (name: string, params: Values, url: URL, search: Values) => CacheKey<unknown>
  readonly descriptor: AnyRoute
  /** Its whole path, the layouts' above it included. */
  readonly path: string
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  readonly commitWhen: CommitWhen
  /** Whether its data and resources are kept in the history entry (`persist: true`). */
  readonly persists: boolean
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly keyOf: (params: Values, url: URL, search: Values) => string
  readonly tagsOf: (params: Values, data: unknown, search: Values) => ReadonlyArray<string>
  readonly actionsOf: ActionsFor<Values, unknown, Values>
  readonly resourcesOf: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly role: MountRole
  readonly children: ReadonlyArray<MountedRoute>
  /** What runs before the branch loads, in order. */
  readonly guards: Guards
  /** The query an address reads its data from, when the route's `load` returns one
   * (`Route.query`): asked of the load without running anything. Null otherwise. */
  readonly prepareKey: (params: Values, url: URL, search: Values) => Effect.Effect<Option.Option<InvalidQueryArgs>>
  readonly queryOf: (params: Values, url: URL, search: Values) => Option.Option<AnyRouteQuery>
  /** Its address, from its params and `{ search }`, as `HrefArgs` say. */
  readonly link: (...args: ReadonlyArray<unknown>) => Effect.Effect<string, InvalidRouteParams | InvalidSearch>
  readonly hrefResult: (...args: ReadonlyArray<unknown>) => Result.Result<string, InvalidRouteParams | InvalidSearch | HrefEncoderError>
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
}

type CacheKeyContext<P, S> = { readonly params: P; readonly url: URL } &
  ([keyof S] extends [never] ? { readonly search?: {} } : { readonly search: S })

export interface DefinedRoute<
  S extends ParamsSchema | undefined,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources = {},
  Acts extends Actions = {},
  SS extends SearchSchema | undefined = undefined,
  G extends Guards = [],
> extends AnyRoute {
  readonly id: Id
  readonly params: S
  readonly search: SS
  /** Loads the data: the route's loader, or its query's `get`. */
  readonly load: (context: LoadContext<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<Data, E, R>
  /** The key for this route's data, for synchronous codecs: its query's entry, its own
   * `key`, or else the address it was loaded at. Throws what `cacheKeyResult` says:
   * AsyncQueryKey if the query arguments require asynchronous encoding,
   * InvalidQueryArgs if they are invalid, QueryKeyDefect if their codec died. A view's
   * own is `props.dataKey`, which is also right for a layout with no key. */
  readonly cacheKey: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => CacheKey<Data>
  /** The same as a Result, for code that is not an Effect and will not throw. */
  readonly cacheKeyResult: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => Result.Result<CacheKey<Data>, CacheKeyError>
  /** The canonical key for store reads and writes, including asynchronous codecs. */
  readonly cacheKeyEffect: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<CacheKey<Data>, InvalidQueryArgs>
  /** Types only. */
  readonly "~types": {
    readonly params: Decoded<S>
    readonly search: DecodedSearch<SS>
    readonly data: Data
    /** The load's errors and its guards'. */
    readonly error: E | GuardError<G[number]>
    /** What the route needs from the app, but what its guards give it and the router's
     * own store (a load's `Query.get` reads it), and what the guards themselves need.
     * Never a `Scope`: the router runs each load, resource, action and guard in one of
     * its own, closed when it ends. Mounted as a layout, what its guards give reaches
     * the routes under it too (`ServicesIn`). */
    readonly services:
      | Exclude<R | ResourceServices<Res> | ActionServices<Acts>, GuardsGive<G> | Cache | Loads | Scope.Scope>
      | Exclude<GuardsNeed<G>, Scope.Scope>
    /** What reading it needs, its guards, loads and resources, without what only its
     * actions use: what a server that draws it, and runs no action, asks for. */
    readonly reads:
      | Exclude<R | ResourceServices<Res>, GuardsGive<G> | Cache | Loads | Scope.Scope>
      | Exclude<GuardsNeed<G>, Scope.Scope>
    /** What its guards give the routes under it. */
    readonly gives: GuardsGive<G>
    readonly guardNeeds: Exclude<GuardsNeed<G>, Scope.Scope>
    readonly actions: Acts
    readonly resources: ResourceStates<Res>
  }
}

export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P extends Values } } ? P : Values
export type SearchOf<Rt> = Rt extends { readonly "~types": { readonly search: infer S extends Values } } ? S : Values
export type DataOf<Rt> = Rt extends { readonly "~types": { readonly data: infer D } } ? D : unknown
export type ErrorOf<Rt> = Rt extends { readonly "~types": { readonly error: infer E } } ? E : unknown
export type GuardServicesOf<Rt> = Rt extends { readonly "~types": { readonly guardNeeds: infer R } } ? R : unknown
export type ServicesOf<Rt> = Rt extends { readonly "~types": { readonly services: infer R } } ? R : unknown
/** What reading a route needs (its guards, loads and resources), without what only its
 * actions use. */
export type ReadServicesOf<Rt> = Rt extends { readonly "~types": { readonly reads: infer R } } ? R : unknown
export type ResourcesOf<Rt> = Rt extends { readonly "~types": { readonly resources: infer X } } ? X : Readonly<Record<string, ResourceState<unknown, unknown>>>
type DeclaredGives<Rt> = Rt extends { readonly "~types": { readonly gives: infer G } } ? G : never
type MissingGives<Rt, Possible> = Rt extends unknown ? Exclude<Possible, DeclaredGives<Rt>> : never
/** Only services provided by every possible descriptor may be removed from a child's requirements. */
export type GivesOf<Rt> = Exclude<DeclaredGives<Rt>, MissingGives<Rt, DeclaredGives<Rt>>>

const DEFAULT_STALE = Duration.seconds(30)

/** The options of any route, its own types erased: what `define` reads once the
 * overloads have checked them. Its callbacks take what `match` decoded with this
 * route's own schemas, which is what they were typed for. */
interface ErasedSpec {
  readonly dataSchema?: Codec
  readonly id: RouteId
  readonly params?: ParamsSchema
  readonly search?: SearchSchema
  readonly load: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown> | AnyRouteQuery
  readonly key?: (context: { readonly params: Values; readonly search: Values; readonly url: URL }) => string
  readonly actions?: (builder: ActionBuilder<Values, unknown, Values>) => ActionsFor<Values, unknown, Values>
  readonly tags?: (context: { readonly params: Values; readonly search: Values; readonly data: unknown }) => ReadonlyArray<string>
  readonly resources?: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly persist?: Persist
  readonly commit?: CommitWhen
  readonly onLoadError?: ErrorPlacement | ((error: unknown) => ErrorPlacement)
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  readonly guards?: Guards
}

/**
 * A route: what an address loads and how, with no address of its own. Its params
 * schema names the params of the path it is mounted at, its layouts' included; the
 * app's tree (`Route.tree`, `WebRouter.define`) gives it that path and its place, and
 * checks the two agree.
 *
 * ```ts
 * export const project = Route.define({
 *   id: "project",
 *   params: Schema.Struct({ id: ProjectId }),
 *   load: ({ params }) => Route.query(ProjectById, { id: params.id }),
 * })
 * ```
 */
function define<
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: WithParams<S, Id, Data, E, R, Res, Acts, SS, G>,
): DefinedRoute<S, Id, Data, E, R, Res, Acts, SS, G>
function define<
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: WithoutParams<Id, Data, E, R, Res, Acts, SS, G>,
): DefinedRoute<undefined, Id, Data, E, R, Res, Acts, SS, G>
function define(options: ErasedSpec): unknown {
  const spec = { ...options }
  // What the route leaves unsaid, said once.
  const paramsSchema = Option.fromNullishOr(spec.params)
  const searchSchema = Option.fromNullishOr(spec.search)
  // A mutable guard object may be reused by the caller. Keep the run function
  // whose input and output were counted when this descriptor was declared.
  const guards = Object.freeze((spec.guards ?? []).map((one): AnyGuard =>
    Object.freeze({ _tag: "Guard", run: one.run.bind(one) })))
  const tags = spec.tags ?? (() => [])
  const resources = spec.resources ?? (() => ({}))
  const actionsOf = Object.freeze({ ...(spec.actions ?? (() => ({})))({ action: buildAction }) })
  const placementOf = Matching.value(spec.onLoadError ?? "origin").pipe(
    Matching.when(Predicate.isFunction, (decide) => decide),
    Matching.orElse((placement) => () => placement),
  )
  /** The address the route itself matched, as a key. */
  const addressKey = (url: URL) => `${spec.id}:${url.pathname}${url.search}`
  // The entry of which query an address reads, for a route whose data is a query's:
  // asked of its `load`, which only says it, before any load. Asked once per address
  // (its decoded params, which a navigation keeps). An Effect it returns instead is
  // let go unrun: it runs only to load.
  const never = new AbortController().signal
  const describe = (params: Values, url: URL, search: Values) =>
    Option.filter(Option.liftThrowable(spec.load)({ params, search, url, signal: never }), isRouteQuery)
  const asked = new WeakMap<object, Map<string, Option.Option<AnyRouteQuery>>>()
  const queryAt = (params: Values, url: URL, search: Values = {}): Option.Option<AnyRouteQuery> => {
    const byHref = asked.get(params) ?? new Map<string, Option.Option<AnyRouteQuery>>()
    asked.set(params, byHref)
    return Option.getOrElse(Option.fromUndefinedOr(byHref.get(url.href)), () => {
      // A description that throws as it is built says nothing here: run, it is a defect.
      const found = describe(params, url, search)
      byHref.set(url.href, found)
      return found
    })
  }
  // A match owns its descriptor and encoded key, including effectful argument codecs.
  // Invalid arguments remember their failure too: no subsequent cache lookup can
  // turn the address's display name into a query entry.
  const resolved = new WeakMap<AnyRouteQuery, Result.Result<string, InvalidQueryArgs>>()
  const encodedKey = (query: AnyRouteQuery) => {
    const previous = resolved.get(query)
    return previous ? Effect.fromResult(previous) : Query.entryKey(query.source.definition, query.args)
  }
  const prepareKey = (params: Values, url: URL, search: Values) =>
    Option.match(queryAt(params, url, search), {
      onNone: () => Effect.succeedNone,
      onSome: (query) => Effect.map(Effect.result(encodedKey(query)), (key) => {
        resolved.set(query, key)
        return Result.getFailure(key)
      }),
    })
  // A query's loader is its fetcher, handed what a loader is: the router reads it
  // through the store under the entry's key, with the query's timing.
  const fetching = (query: AnyRouteQuery, context: LoadContext) =>
    Effect.gen(function*() {
      // Arguments that name no entry (a check the types could not make) are a bug of
      // the route's: a defect, never a read of another entry.
      yield* Effect.orDie(encodedKey(query))
      return yield* query.fetch({
        signal: context.signal,
        cache: context.cache ?? "default",
        respond: context.respond ?? (() => undefined),
      })
    })
  const run = (source: ReturnType<typeof spec.load>, context: LoadContext) =>
    isRouteQuery(source) ? fetching(source, context) : source
  const loader = (context: LoadContext): Effect.Effect<unknown, unknown, unknown> =>
    run(Option.getOrElse(queryAt(context.params, context.url, context.search), () => spec.load(context)), context)
  const ownName = (params: Values, url: URL, search: Values, unkeyed: (url: URL) => string) =>
    spec.key ? spec.key({ params, search, url }) : unkeyed(url)
  /** The key of its data at an address: its query's entry, its own `key`, or else
   * `unkeyed`, the address as the route took it. */
  const keyWith = (unkeyed: (url: URL) => string) => (params: Values, url: URL, search: Values = {}): string =>
    Option.match(queryAt(params, url, search), {
      // Its entry's key, as it was prepared or worked out now; the address, if its
      // arguments name no entry.
      onSome: (query) => {
        const prepared = resolved.get(query)
        return prepared ? Result.getOrElse(prepared, () => addressKey(url)) : Query.keyOf(query.source.definition, query.args) ?? addressKey(url)
      },
      onNone: () => ownName(params, url, search, unkeyed),
    })

  const ownKey = (name: string): CacheKey<unknown> => spec.dataSchema ? schemaKey(name, spec.dataSchema) : routeKey(name, route)
  const matchedKey = (name: string, params: Values, url: URL, search: Values) =>
    Option.match(queryAt(params, url, search), {
      onNone: () => ownKey(name),
      onSome: (query) => schemaKey(name, query.source.definition.success),
    })
  const cacheKeyEffect = ({ params, search = {}, url }: { params: Values; search?: Values; url: URL }): Effect.Effect<CacheKey<unknown>, InvalidQueryArgs> =>
    // A caller supplies the decoded inputs independently. Only a mounted match
    // owns a stable params/search pair and can reuse its prepared query.
    Effect.suspend(() => Option.match(describe(params, url, search), {
      onNone: () => Effect.succeed(ownKey(ownName(params, url, search, addressKey))),
      onSome: (query) => Effect.map(Query.entryKey(query.source.definition, query.args), (name) => schemaKey(name, query.source.definition.success)),
    }))
  const cacheKeyResult = (address: { params: Values; search?: Values; url: URL }): Result.Result<CacheKey<unknown>, CacheKeyError> =>
    synchronousResult(cacheKeyEffect(address), (cause, asynchronous) =>
      Bool.match(asynchronous, {
        onTrue: () => new AsyncQueryKey({ routeId: spec.id }),
        onFalse: () => new QueryKeyDefect({ routeId: spec.id, cause }),
      }))

  /** The route at a path of a tree, with the routes under it. */
  const mount = (path: string, role: MountRole, children: ReadonlyArray<MountedRoute>): MountedRoute => {
    // Without a key: the address the route itself matched. A layout matches only its
    // prefix, so its pages, and their queries, never change what it is.
    const ownSegments = Bool.match(path === "/", { onTrue: () => 1, onFalse: () => path.split("/").length })
    const unkeyed = role === "Page" ? addressKey
      : (url: URL) => `${spec.id}:${url.pathname.split("/").slice(0, ownSegments).join("/") || "/"}`
    return {
      id: spec.id,
      descriptor: route,
      dataSchema: spec.dataSchema,
      [dataKeyOfMatch]: matchedKey,
      path,
      params: spec.params,
      search: spec.search,
      staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
      freshness: spec.freshness ?? "staleTime",
      commitWhen: spec.commit ?? "when-ready",
      // A query's data is kept with its own schema, unless the route names another.
      persists: spec.persist === true,
      prepareKey,
      queryOf: (params, url, search) => Option.filter(queryAt(params, url, search), (query) => {
        const prepared = resolved.get(query)
        return !prepared || Result.isSuccess(prepared)
      }),
      placementOf,
      tagsOf: (params: Values, data: unknown, search: Values = {}) => tags({ params, search, data }),
      actionsOf,
      keyOf: keyWith(unkeyed),
      resourcesOf: resources,
      role,
      children,
      guards,
      [runLoader]: loader,
      ...encoder(path, paramsSchema, searchSchema),
    }
  }

  const route = Object.assign(new RouteDescriptor(mount), {
    ...spec,
    guards,
    params: spec.params,
    search: spec.search,
    // A query's loader is its `get`: what reads the cache, fetching when it must.
    load: (context: LoadContext) => Effect.suspend(() => run(spec.load(context), context)),
    cacheKeyResult,
    // The synchronous facade: it throws what the Result says.
    cacheKey: (address: { params: Values; search?: Values; url: URL }) => Result.getOrThrow(cacheKeyResult(address)),
    cacheKeyEffect,
    [routeResources]: resources,
  })
  Object.freeze(route)
  return route
}

export const Route = { define, tree, query, guard, redirect }
