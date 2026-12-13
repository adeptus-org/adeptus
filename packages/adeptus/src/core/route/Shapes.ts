import type { Effect, Layer, Option, Result, Scope } from "effect"
import type { DataKey, RouteId } from "../Ids"
import type { CacheKey, Codec } from "../store/Store"
import type { dataKeyOfMatch } from "../cache/CacheKey"
import type { Cache } from "../cache/CachePort"
import type { AsyncQueryKey, HrefEncoderError, InvalidQueryArgs, InvalidRouteParams, InvalidSearch, QueryKeyDefect } from "../errors"
import type { FreshnessMode } from "../cache/Freshness"
import type { Loads } from "../loads/Loads"
import type { ResourceState } from "../ResourceState"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { ActionServices, Actions, ActionsFor } from "./Actions"
import type { Values } from "./Schemas"
import type { GuardError, Guards, GuardsGive, GuardsNeed, Redirect } from "./Guards"
import type { MountRole, RouteDescriptor } from "./Mount"
import type { CommitWhen, Decoded, DecodedSearch, ErrorPlacement, ParamsSchema, SearchSchema } from "./Schemas"
import type { LoadContext, ResourceServices, ResourceStates, Resources, ServerResourceServices } from "./Spec"

// What a route is once declared, and once mounted: the shapes the router, the tree and
// the views read, and the types read off them.

export const runLoader = Symbol("runRouteLoader")
/** The resources declared by this descriptor. */
export const routeResources = Symbol("routeResources")

/** Why a route's key could not be worked out synchronously. */
export type CacheKeyError = InvalidQueryArgs | AsyncQueryKey | QueryKeyDefect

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
  /** The public wire contract of an opted-in Effect loader. */
  readonly transport?: { readonly success: Codec; readonly error: Codec }
  readonly [dataKeyOfMatch]: (name: DataKey, params: Values, url: URL, search: Values) => CacheKey<unknown>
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
  readonly keyOf: (params: Values, url: URL, search: Values) => DataKey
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

export type CacheKeyContext<P, S> = { readonly params: P; readonly url: URL } &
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
  P extends ReadonlyArray<Layer.Any> = [],
  Server extends boolean = true,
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
    /** The load's errors and its guards'. Never a redirect: the router follows one, from
     * a guard or from a load of its own, and no view is told of it. */
    readonly error: Exclude<E, Redirect> | GuardError<G[number]>
    /** What the route needs from the app, but what its guards give it and the router's
     * own store (a load's `Query.get` reads it, and a guard's: one that needs a datum to
     * decide reads it there), and what the guards themselves need.
     * Never a `Scope`: the router runs each load, resource, action and guard in one of
     * its own, closed when it ends. Mounted as a layout, what its guards give reaches
     * the routes under it too (`ServicesIn`). */
    readonly services:
      | Exclude<R | ResourceServices<Res> | ActionServices<Acts>, GuardsGive<G> | Cache | Loads | Scope.Scope>
      | Exclude<GuardsNeed<G>, Cache | Loads | Scope.Scope>
    /** Whether the descriptor has a public transport contract. */
    readonly server: Server
    /** All guards, plus loads and resources for server-renderable routes. */
    readonly reads:
      | Exclude<Server extends true ? R | ServerResourceServices<Res> : never, GuardsGive<G> | Cache | Loads | Scope.Scope>
      | Exclude<GuardsNeed<G>, Cache | Loads | Scope.Scope>
    /** What its guards give the routes under it. */
    readonly gives: GuardsGive<G>
    readonly guardNeeds: Exclude<GuardsNeed<G>, Cache | Loads | Scope.Scope>
    /** The Layers its level holds (`provides`): already counted in `G`, its branch's
     * steps; kept apart so a tree can refuse them on a page. */
    readonly provides: P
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
/** The Layers a route's level holds, if any: what only a layout may declare. */
export type ProvidesOf<Rt> = Rt extends { readonly "~types": { readonly provides: infer P } } ? P : readonly []
/** Only services provided by every possible descriptor may be removed from a child's requirements. */
export type GivesOf<Rt> = Exclude<DeclaredGives<Rt>, MissingGives<Rt, DeclaredGives<Rt>>>
