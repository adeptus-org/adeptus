import type { Duration, Effect, Layer, Schema } from "effect"
import type { RouteId } from "../Ids"
import type { Codec } from "../store/Store"
import type { FreshnessMode } from "../cache/Freshness"
import type { ResourceState } from "../ResourceState"
import type { AnyRouteQuery, QueryBinding, RouteQuery } from "../query/RouteQuery"
import type { QueryTag } from "../query/Tag"
import type { ActionBuilder, Actions, ActionsFor } from "./Actions"
import type { Values } from "./Schemas"
import type { GuardError, Guards, Provisions } from "./Guards"
import type { CommitWhen, DecodedSearch, ErrorPlacement, ParamsSchema, SearchSchema } from "./Schemas"

// What a route is declared with: what its load is handed, where its data comes from,
// and its options, typed by the overloads of `define` and erased once they are checked.

/** An address is all a route can use to choose a query. */
export interface QueryContext<Params extends Values = Values, Search extends Values = Values> {
  readonly params: Params
  /** The query, decoded with the route's `search` schema: `{}` without one. */
  readonly search: Search
  readonly url: URL
}

/** The execution context a loader receives when the router reads its data. */
export interface LoadContext<Params extends Values = Values, Search extends Values = Values> extends QueryContext<Params, Search> {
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
export type DirectLoad<Params extends Values = Values, Search extends Values = Values> =
  QueryContext<Params, Search> & Pick<LoadContext, "signal"> & Partial<Pick<LoadContext, "formData" | "cache" | "respond">>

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

export type ResourceServices<Res> = Res[keyof Res] extends infer T ? T extends QueryBinding<infer _A, infer _E, infer R> ? R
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
   * same data. A page defaults to its id, pathname and search. A layout uses
   * its id and matched path prefix. Each resource uses its own query key. */
  readonly key?: (context: { readonly params: Params; readonly search: Search; readonly url: URL }) => string
  /** Typed tags this data answers to, besides its key, for an action's `invalidates`
   * (e.g. `Query.tag("projects")`). */
  readonly tags?: (context: { readonly params: Params; readonly search: Search; readonly data: Data }) => ReadonlyArray<QueryTag>
  /** How long a loaded result (and each resource) is fresh. A stale one is shown at
   * once and loaded again behind it. Defaults to 30 seconds. */
  readonly staleTime?: Duration.Input
  /** `staleTime` (the default) or `http`: how long the data is fresh, and how long it
   * may then be drawn while it loads again, are what the response's `Cache-Control`
   * says (handed to `respond`). A response that says nothing falls back to `staleTime`. */
  readonly freshness?: FreshnessMode
}

type DataSource<Params extends Values, Search extends Values, Data, E, R, Kind extends SourceKind> =
  | EffectSource<Params, Search, Data, E, R> & {
    /** A shared memory contract. By itself this never makes data public. */
    readonly dataSchema?: Schema.Codec<NoInfer<Data>, unknown>
    readonly errorSchema?: never
    readonly ssr?: false
  }
  | EffectSource<Params, Search, Data, E, R> & {
    /** Opt into server rendering and hydration. Every field encoded by dataSchema is public. */
    readonly ssr: true
    readonly dataSchema: Schema.Codec<NoInfer<Data>, unknown>
    /** Only declared failures travel with the HTML. Redirects use HTTP Location. */
    readonly errorSchema?: Schema.Codec<E, unknown>
  }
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

export type RouteOptions<
  Id extends string,
  Params extends Values,
  Search extends Values,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  G extends Guards,
  P extends ReadonlyArray<Layer.Any>,
  Kind extends SourceKind,
> = DataSource<Params, Search, Data, E, R, Kind> & {
  readonly ssr?: Kind
  readonly id: Id
  /** Run in their order, before anything of the branch loads (its own data, its
   * children's, its resources, an action sent to it): see `Route.guard`. A layout's
   * guards stay passed while its children change, for one session and its params. */
  readonly guards?: G
  /** Services this layout's level holds: each Layer built once its guards pass (it may
   * use what they gave), in its order, kept while the layout stays on screen, and
   * released when it goes. The routes under it, their loads, resources and actions
   * read them; the types take them out of what the app must provide. A layout's only:
   * a page mounted with `provides` does not compile (`Route.tree`). */
  readonly provides?: P
  /** What changes this route's page can send, by name. */
  readonly actions?: (builder: ActionBuilder<Params, Data, Search>) => Acts & ActionsFor<NoInfer<Params>, NoInfer<Data>, NoInfer<Search>>
  readonly resources?: (context: { readonly data: Data; readonly params: Params; readonly search: Search }) => Res
  readonly persist?: Persist
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: E | GuardError<Steps<G, P>[number]>) => ErrorPlacement)
}

/** The Layers a route provides, as declared: none when it declares none. (`define`
 * defaults `P` to its own constraint: a default of `[]` breaks the inference of a Layer
 * built in place, `Layer.succeed(Tag, value)`, so an absent `provides` leaves `P` wide.) */
export type Provided<P extends ReadonlyArray<Layer.Any>> = ReadonlyArray<Layer.Any> extends P ? readonly [] : P

/** What runs before a route's branch loads, in order: its guards, then what it provides. */
export type Steps<G extends Guards, P extends ReadonlyArray<Layer.Any>> = readonly [...G, ...Provisions<Provided<P>>]

export type WithParams<
  S extends ParamsSchema,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
  P extends ReadonlyArray<Layer.Any>,
  Kind extends SourceKind,
> =
  & RouteOptions<Id, S["Type"], DecodedSearch<SS>, Data, E, R, Res, Acts, G, P, Kind>
  & {
    /** The params of the address it is mounted at, the layouts' above it included:
     * the app's tree checks that its path names these and no other. */
    readonly params: S
    /** The query's fields, typed: what the loader, the key, the actions and the views
     * receive, and what a link to it asks for. */
    readonly search?: SS
  }
export type WithoutParams<
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
  P extends ReadonlyArray<Layer.Any>,
  Kind extends SourceKind,
> =
  & RouteOptions<Id, {}, DecodedSearch<SS>, Data, E, R, Res, Acts, G, P, Kind>
  & { readonly params?: never; readonly search?: SS }

/** The options of any route, its own types erased: what `define` reads once the
 * overloads have checked them. Its callbacks take what `match` decoded with this
 * route's own schemas, which is what they were typed for. */
export interface ErasedSpec {
  readonly dataSchema?: Codec
  readonly ssr?: boolean
  readonly errorSchema?: Codec
  readonly id: RouteId
  readonly params?: ParamsSchema
  readonly search?: SearchSchema
  readonly query?: (context: QueryContext) => AnyRouteQuery
  readonly load?: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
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
  readonly provides?: ReadonlyArray<Layer.Layer<never, unknown, unknown>>
}
