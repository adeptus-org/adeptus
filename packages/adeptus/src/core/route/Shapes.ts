import type { Effect, Layer, Option, Result, Scope } from "effect"
import type { DataKey, RouteId } from "../Ids"
import type { CacheKey, Codec } from "../store/Store"
import type { ReadContract } from "../ResultContract"
import type { Cache } from "../cache/CachePort"
import type {
  AsyncQueryKey,
  HrefEncoderError,
  InvalidQueryArgs,
  InvalidRouteParams,
  InvalidSearch,
  QueryKeyDefect,
} from "../errors"
import type { FreshnessMode } from "../cache/Freshness"
import type { Loads } from "../loads/Loads"
import type { ResourceState } from "../ResourceState"
import type { Source } from "./Queries"
import type { ActionServices, Actions, ActionsFor } from "./Actions"
import type { Values } from "./Schemas"
import type { MountedGuard, MountedProvider, Provided, RouteError } from "./BranchSpec"
import type { MountRole, RouteDescriptor } from "./Mount"
import type { CommitWhen, Decoded, DecodedSearch, ErrorPlacement, ParamsSchema, SearchSchema } from "./Schemas"
import type { DirectLoad, ResourceServices, ResourceStates, Resources, ServerResourceServices } from "./Spec"

// What a route is once declared, and once mounted: the shapes the router, the tree and
// the views read, and the types read off them.

/** The resources declared by this descriptor. */
export const routeResources = Symbol("routeResources")

/** Why a route's key could not be worked out synchronously. */
export type CacheKeyError = InvalidQueryArgs | AsyncQueryKey | QueryKeyDefect

/** What every route has, whatever its params, data and errors: a descriptor of what an
 * address loads, with no address of its own. The app's tree (`Route.tree`) gives it its
 * path and its place.
 *
 * @since 0.1.0
 * @category Routing
 */
export interface AnyRoute extends RouteDescriptor {
  readonly id: RouteId | undefined
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly [routeResources]: MountedRoute["resourcesOf"]
}

/** A route mounted at a path of a tree, with the routes under it: what the router
 * matches, loads, guards and links. Made by `Route.tree`. */
export interface MountedRoute {
  readonly id: RouteId
  /** Explicit rendering policy. By default only queries and empty routes render. */
  readonly ssr: boolean | undefined
  readonly dataSchema: Codec | undefined
  /** The public wire contract of an opted-in Effect loader. */
  readonly transport: ReadContract | undefined
  readonly descriptor: AnyRoute
  /** Its whole path, the layouts' above it included. */
  readonly path: string
  readonly params: ParamsSchema | undefined
  readonly decodeSearch: (params: URLSearchParams) => Effect.Effect<Values, InvalidSearch>
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  readonly commitWhen: CommitWhen
  /** Whether its data and resources are kept in the history entry (`persist: true`). */
  readonly persists: boolean
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly keyOf: (params: Values, url: URL, search: Values) => DataKey
  readonly tagsOf: (params: Values, data: unknown, search: Values) => ReadonlyArray<string>
  readonly actionsOf: ActionsFor<Values, unknown, Values>
  readonly resourcesOf: (context: {
    readonly data: unknown
    readonly params: Values
    readonly search: Values
  }) => Resources
  readonly role: MountRole
  readonly children: ReadonlyArray<MountedRoute>
  readonly guard: Option.Option<MountedGuard>
  readonly provides: Option.Option<MountedProvider>
  readonly source: Source
  /** Its address, from its params and `{ search }`, as `HrefArgs` say. */
  readonly link: (...args: ReadonlyArray<unknown>) => Effect.Effect<string, InvalidRouteParams | InvalidSearch>
  readonly hrefResult: (
    ...args: ReadonlyArray<unknown>
  ) => Result.Result<string, InvalidRouteParams | InvalidSearch | HrefEncoderError>
}

export type CacheKeyContext<P, S> = { readonly params: P; readonly url: URL } & ([keyof S] extends [never]
  ? { readonly search?: {} }
  : { readonly search: S })

/** A level cannot satisfy its own guard or Layer dependencies. Only reads and
 * actions happen after the Layer has provided its services. */
type External<R> = Exclude<R, Cache | Loads | Scope.Scope>
type LevelNeeds<GR, P extends Layer.Any> = External<GR | Layer.Services<P>>
type Needs<R, GR, P extends Layer.Any> = External<Exclude<R, Provided<P>>> | LevelNeeds<GR, P>

/** The literal name a tree gives a descriptor. A descriptor can be mounted
 * at different paths in different trees, so only a placement knows that name. */
export type IdOf<R> = R extends { readonly id: infer Id extends RouteId }
  ? Id
  : R extends { readonly "~mountedId"?: infer Id extends RouteId }
    ? Id
    : RouteId

/** A route as `Route.define` returns it, typed by what it declares: its params and
 * search schemas, its id, its data and error, the services it needs, its resources
 * and its actions.
 *
 * @since 0.1.0
 * @category Routing
 */
export type DefinedRoute<
  S extends ParamsSchema | undefined,
  Id extends RouteId | undefined,
  Data,
  E,
  R,
  Res extends Resources = {},
  Acts extends Actions = {},
  SS extends SearchSchema | undefined = undefined,
  GE = never,
  GR = never,
  P extends Layer.Any = never,
  Server extends boolean = true,
> = AnyRoute & {
  readonly id: Id
  readonly params: S
  readonly search: SS
  /** Runs the route's loader or query fetcher directly, outside the router's store. */
  readonly load: (context: DirectLoad<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<Data, E, R>
  /** Types only. */
  readonly "~types": {
    readonly params: Decoded<S>
    readonly search: DecodedSearch<SS>
    readonly data: Data
    /** Redirects are followed by the router and never reach an error view. */
    readonly error: RouteError<E, GE, P>
    readonly services: Needs<R | ResourceServices<Res> | ActionServices<Acts>, GR, P>
    /** Whether the descriptor has a public transport contract. */
    readonly server: Server
    readonly reads: Needs<Server extends true ? R | ServerResourceServices<Res> : never, GR, P>
    readonly gives: Provided<P>
    readonly levelNeeds: LevelNeeds<GR, P>
    readonly actions: Acts
    readonly resources: ResourceStates<Res>
  }
} & (Id extends RouteId
    ? {
        /** The key for this route's data, for synchronous codecs: its query's entry, its own
         * `key`, or else the address it was loaded at. Throws what `cacheKeyResult` says:
         * AsyncQueryKey if the query arguments require asynchronous encoding,
         * InvalidQueryArgs if they are invalid, QueryKeyDefect if their codec died. A view's
         * own is `props.dataKey`, which is also right for a layout with no key. */
        readonly cacheKey: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => CacheKey<Data>
        /** The same as a Result, for code that is not an Effect and will not throw. */
        readonly cacheKeyResult: (
          context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>,
        ) => Result.Result<CacheKey<Data>, CacheKeyError>
        /** The canonical key for store reads and writes, including asynchronous codecs. */
        readonly cacheKeyEffect: (
          context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>,
        ) => Effect.Effect<CacheKey<Data>, InvalidQueryArgs>
      }
    : {})

/** A route's path params, as its schema decodes them; `Values` for a route of no known types.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P extends Values } } ? P : Values
/** A route's query, as its `search` schema decodes it; `Values` for a route of no known types.
 *
 * @since 0.1.0
 * @category Routing
 */
export type SearchOf<Rt> = Rt extends { readonly "~types": { readonly search: infer S extends Values } } ? S : Values
/** What a route's load gives: the data its views read.
 *
 * @since 0.1.0
 * @category Routing
 */
export type DataOf<Rt> = Rt extends { readonly "~types": { readonly data: infer D } } ? D : unknown
/** What a route's load, guards and Layer may fail with, redirects left out: what its
 * error view is drawn with.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ErrorOf<Rt> = Rt extends { readonly "~types": { readonly error: infer E } } ? E : unknown
export type LevelServicesOf<Rt> = Rt extends { readonly "~types": { readonly levelNeeds: infer R } } ? R : unknown
/** The services a route needs of the app: those of its load, resources, actions,
 * guards and Layer, less what its own Layer provides.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ServicesOf<Rt> = Rt extends { readonly "~types": { readonly services: infer R } } ? R : unknown
/** What reading a route needs (its guards, loads and resources), without what only its
 * actions use.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ReadServicesOf<Rt> = Rt extends { readonly "~types": { readonly reads: infer R } } ? R : unknown
/** The state of each resource a route declares, by name.
 *
 * @since 0.1.0
 * @category Routing
 */
export type ResourcesOf<Rt> = Rt extends { readonly "~types": { readonly resources: infer X } }
  ? X
  : Readonly<Record<string, ResourceState<unknown, unknown>>>
type DeclaredGives<Rt> = Rt extends { readonly "~types": { readonly gives: infer G } } ? G : never
type MissingGives<Rt, Possible> = Rt extends unknown ? Exclude<Possible, DeclaredGives<Rt>> : never
/** Only services provided by every possible descriptor may be removed from a child's requirements. */
export type GivesOf<Rt> = Exclude<DeclaredGives<Rt>, MissingGives<Rt, DeclaredGives<Rt>>>
