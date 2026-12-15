import type { Duration, Effect, Layer, Schema } from "effect"
import type { RouteId } from "../Ids"
import type { Codec } from "../store/Store"
import type { FreshnessMode } from "../cache/Freshness"
import type { ResourceState } from "../ResourceState"
import type { AnyRouteQuery, QueryBinding, RouteQuery } from "../query/RouteQuery"
import type { QueryTag } from "../query/Tag"
import type { ActionBuilder, Actions, ActionsFor } from "./Actions"
import type { Values } from "./Schemas"
import type {
  Guard,
  LayerFactory,
  MountedGuard,
  MountedLayer,
  MountedProvider,
  QueryContext,
  RouteError,
} from "./BranchSpec"
import type { CommitWhen, Decoded, DecodedSearch, ErrorPlacement, ParamsSchema, SearchSchema } from "./Schemas"

// What a route is declared with: what its load is handed, where its data comes from,
// and its options, typed by the overloads of `define` and erased once they are checked.

export type { QueryContext } from "./BranchSpec"

/** The execution context a loader receives when the router reads its data.
 *
 * @since 0.1.0
 * @category Data
 */
export interface LoadContext<Params extends Values = Values, Search extends Values = Values> extends QueryContext<
  Params,
  Search
> {
  /** The load's own: aborted when the load ends, and when it is interrupted (the
   * router stops, the session changes). A load is shared by every navigation that
   * asks for the same route and params, so a navigation that is replaced does
   * not abort it: the result still goes to the cache. The load also runs in a Scope
   * of its own, closed when it ends: what it acquires is released then. */
  readonly signal: AbortSignal
  /** The body of a submitted form (POST). A GET form puts its fields in `url`. */
  readonly formData: FormData | null
  /** For `fetch(url, { cache })`: `no-cache` when the router loads it again behind
   * what it shows, so the browser's HTTP cache asks the server (a conditional
   * request with the ETag, a 304 when nothing changed) instead of answering with
   * the copy that is stale. `default` otherwise. */
  readonly cache: RequestCache
  /** Hands the router the response, for a route with `freshness: "http"`: its
   * `Cache-Control` and `Age` decide how long the data is fresh. */
  readonly respond: (response: Response | Headers) => void
}

/** Outside the router, the caller can supply its own HTTP options. */
export type DirectLoad<Params extends Values = Values, Search extends Values = Values> = QueryContext<Params, Search> &
  Pick<LoadContext, "signal"> &
  Partial<Pick<LoadContext, "formData" | "cache" | "respond">>

// Resources -------------------------------------------------------------------

/** Data a screen can be drawn without: each starts as soon as its route's data is
 * here, and arrives by itself. The keys are the app's. Each is a query's entry
 * (`Route.query(NotesOf, { … })`): shared by every screen and route that reads it,
 * made old by the query's `invalidate`, kept and shipped with its schemas. Something
 * only the browser may read uses `Route.query(Source, args, { delivery: "client" })`. */
export type Resource = AnyRouteQuery
export type Resources = Readonly<Record<string, Resource>>

export type ResourceStates<Res> = {
  readonly [K in keyof Res]: Res[K] extends QueryBinding<infer A, infer E, infer _R> ? ResourceState<A, E> : never
}

export type ResourceServices<Res> = Res[keyof Res] extends infer T
  ? T extends QueryBinding<infer _A, infer _E, infer R>
    ? R
    : never
  : never

/** Browser-only reads do not require their services in the server request layer. */
export type ServerResourceServices<Res> = ResourceServices<{
  [K in keyof Res]: Exclude<Res[K], { readonly delivery: "client" }>
}>

// Persist ---------------------------------------------------------------------

/** `persist: true` keeps the route's data, and its resources, in the history entry
 * too, each encoded with its own query's `success`: a load of its own (an Effect) is
 * not kept. A reload of the page, or a traversal into a fresh document, then draws
 * what the entry holds at once and loads it again behind it (stale-while-revalidate).
 * A value that cannot be encoded, does not fit the browser's limit, or no longer
 * decodes is dropped, and the page loads as it would without it. The entry is this
 * one's: another tab, or a link to the same address, starts from the network. */
export type Persist = boolean

/** A query supplies its own timing, cache key and transport contract. An
 * Effect loader gains a transport contract only with explicit SSR opt-in. */
export type SourceKind = "RouteQuery" | boolean | undefined
type EffectSource<Params extends Values, Search extends Values, Data, E, R> = {
  readonly query?: never
  readonly load: (context: LoadContext<Params, Search>) => Effect.Effect<Data, E, R>
  /** Override the derived identity only when several addresses share the
   * same data. A page defaults to its id, pathname and the search fields it and
   * its layouts declare, in order of name (a route that declares none: the whole
   * search). A layout uses its id and matched path prefix. Each resource uses its
   * own query key. A load that reads undeclared search from `url` names its own key.
   * An own key is kept as written. It may not start with `query:`, `tag:` or `route:`,
   * the prefixes of query entries, tags and derived address keys: such a key is refused
   * with `ReservedDataKey`. Routes that name the same key share their data. A `#`
   * separates a key's levels: what makes `a` old makes `a#b` (and a resource of `a`)
   * old too. */
  readonly key?: (context: { readonly params: Params; readonly search: Search; readonly url: URL }) => string
  /** Typed tags this data answers to, besides its key, for an action's `invalidates`
   * (e.g. `Query.tag("projects")`). */
  readonly tags?: (context: {
    readonly params: Params
    readonly search: Search
    readonly data: Data
  }) => ReadonlyArray<QueryTag>
  /** How long a loaded result (and each resource) is fresh. A stale one is shown at
   * once and loaded again behind it. Defaults to 30 seconds. */
  readonly staleTime?: Duration.Input
  /** `staleTime` (the default) or `http`: how long the data is fresh, and how long it
   * may then be drawn while it loads again, are what the response's `Cache-Control`
   * says (handed to `respond`). A response that says nothing falls back to `staleTime`. */
  readonly freshness?: FreshnessMode
}

export type DataSource<Params extends Values, Search extends Values, Data, E, R, Kind extends SourceKind> =
  | (EffectSource<Params, Search, Data, E, R> & {
      /** A shared memory contract. By itself this never makes data public. */
      readonly dataSchema?: Schema.Codec<Data, unknown>
      readonly errorSchema?: never
      readonly ssr?: false
    })
  | (EffectSource<Params, Search, Data, E, R> & {
      /** Opt into server rendering and hydration. Every field encoded by dataSchema is public. */
      readonly ssr: true
      readonly dataSchema: Schema.Codec<Data, unknown>
      /** Only declared failures travel with the HTML. Redirects use HTTP Location. */
      readonly errorSchema?: Schema.Codec<E, unknown>
    })
  | {
      readonly load?: never
      readonly errorSchema?: never
      readonly ssr?: never
      /** The data, read from a query (its entry in the store): `({ params }) => Route.query(ProjectById, { id: params.id })`,
       * a description of which entry an address reads. The router asks it before any
       * load (to key the data, share one fetch, ship it from a server), so it runs
       * nothing: `Route.query` only builds the pair. */
      readonly query: (context: QueryContext<Params, Search>) => RouteQuery<Data, E, R> & { readonly _tag: Kind }
      readonly dataSchema?: never
      readonly key?: never
      readonly tags?: never
      readonly staleTime?: never
      readonly freshness?: never
    }

/** Optional spreads cannot guarantee a schema or Layer is present. Once one
 * is inferred, the callbacks and consumers that rely on it require it. */
export type Declared<Fields> = {
  readonly [
    K in keyof Fields as [Fields[K]] extends [undefined] ? never : undefined extends Fields[K] ? never : K
  ]: NonNullable<unknown>
}

/** What a route says beyond its data and its address: shared by `Route.define` and
 * `Page.define`, which names the address itself. A plain object type, so that what
 * a context-sensitive callback (`load`, `query`) infers reaches the ones after it
 * (`actions`, `resources`) while the declaration is still being checked. */
export type LevelOptions<
  Params extends Values,
  Search extends Values,
  Data,
  E,
  Res extends Resources,
  GE,
  GR,
  P extends Layer.Any,
  Kind extends SourceKind,
> = {
  readonly ssr?: Kind
  /** Authorize, refuse or redirect before acquiring this level's services.
   * The guard can read application services and those from parent layouts. */
  readonly guard?: Guard<Params, Search, GE, GR>
  /** Compose services with Layer.mergeAll or Layer.provideMerge. A factory
   * receives this level's decoded params, including its ancestors'. */
  readonly provides?: P | LayerFactory<Params, P>
  readonly resources?: (context: { readonly data: Data; readonly params: Params; readonly search: Search }) => Res
  readonly persist?: Persist
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: RouteError<E, GE, P>) => ErrorPlacement)
}

/** What changes this route's page can send, by name. */
export type ActionsOption<Params extends Values, Search extends Values, Data, Acts extends Actions> = (
  builder: ActionBuilder<Params, Data, Search>,
) => Acts & ActionsFor<NoInfer<Params>, NoInfer<Data>, NoInfer<Search>>

export type RouteOptions<
  Id extends RouteId | undefined,
  S extends ParamsSchema | undefined,
  SS extends SearchSchema | undefined,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  GE,
  GR,
  P extends Layer.Any,
  Kind extends SourceKind,
  Params extends Values = Decoded<S>,
  Search extends Values = DecodedSearch<SS>,
> = DataSource<Params, Search, Data, E, R, Kind> &
  Declared<{ id: Id; params: S; search: SS; provides: P }> &
  LevelOptions<Params, Search, Data, E, Res, GE, GR, P, Kind> & {
    /** Override the tree's path-based identity with a stable application name. */
    readonly id?: Id
    /** Names the path's params, including those of ancestor layouts. */
    readonly params?: S
    /** Only fields declared here appear in decoded search. */
    readonly search?: SS
    /** What changes this route's page can send, by name. */
    readonly actions?: ActionsOption<Params, Search, Data, Acts>
    /** SSR status for a declared load failure at this level. Return undefined
     * for the default. The server's status option has precedence. */
    readonly errorStatus?: (error: NoInfer<RouteError<E, GE, P>>) => number | undefined
  }

/** The options of any route, its own types erased: what `define` reads once the
 * overloads have checked them. Its callbacks take what `match` decoded with this
 * route's own schemas, which is what they were typed for. */
export interface ErasedSpec {
  readonly dataSchema?: Codec
  readonly ssr?: boolean
  readonly errorSchema?: Codec
  readonly id?: RouteId
  readonly params?: ParamsSchema
  readonly search?: SearchSchema
  readonly query?: (context: QueryContext) => AnyRouteQuery
  readonly load?: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
  readonly key?: (context: { readonly params: Values; readonly search: Values; readonly url: URL }) => string
  readonly actions?: (builder: ActionBuilder<Values, unknown, Values>) => ActionsFor<Values, unknown, Values>
  readonly tags?: (context: {
    readonly params: Values
    readonly search: Values
    readonly data: unknown
  }) => ReadonlyArray<string>
  readonly resources?: (context: {
    readonly data: unknown
    readonly params: Values
    readonly search: Values
  }) => Resources
  readonly persist?: Persist
  readonly commit?: CommitWhen
  readonly onLoadError?: ErrorPlacement | ((error: unknown) => ErrorPlacement)
  readonly errorStatus?: (error: unknown) => number | undefined
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  readonly guard?: MountedGuard
  readonly provides?: MountedLayer | MountedProvider
}
