/**
 * What a query is, as types: what its fetch is handed, its definition as the router
 * reads it, and the source every query is made into. A leaf: the query module, its
 * keys and timing, the endpoints and the routes read it without reading each other.
 */
import type { Context, Effect, Layer, Option, Schema, Scope } from "effect"
import type { DataKey } from "../Ids"
import type { ReadContract } from "../ResultContract"
import type { Cache } from "../cache/CachePort"
import type { InvalidQueryArgs } from "../errors"
import type { FreshnessMode } from "../cache/Freshness"
import type { Loads } from "../loads/Loads"
import type { QueryTag } from "./Tag"

/** What a fetch is handed besides its arguments, as a route's loader is.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Fetch {
  /** Aborted when nobody waits for the load any more and the router stops. */
  readonly signal: AbortSignal
  /** For `fetch(url, { cache })`: `no-cache` when the data is loaded again behind what
   * is shown, so the browser's HTTP cache revalidates instead of answering itself. */
  readonly cache: RequestCache
  /** Hands over the response, for a query with `freshness: "http"`: its
   * `Cache-Control` and `Age` decide how long the data is fresh. */
  readonly respond: (response: Response | Headers) => void
}

/** A query's fetcher: what its Layer provides.
 *
 * @since 0.1.0
 * @category Data
 */
export type Fetcher<Args, A, E, R = never> = (args: Args, fetch: Fetch) => Effect.Effect<A, E, R>

/** A schema whose JSON encoding needs no services: what a query's arguments, value
 * and error are, so an entry can be keyed, kept and shipped from a server.
 *
 * @since 0.1.0
 * @category Data
 */
export type NoServices = Schema.Codec<unknown, unknown, never, never>

/** The arguments schema of an `args` option: the schema, or the struct of its fields.
 *
 * @since 0.1.0
 * @category Data
 */
export type ArgsSchema<Args> = Args extends Schema.Top
  ? Args
  : Args extends Schema.Struct.Fields
    ? Schema.Struct<Args>
    : never

/** What the router reads of any query: its definition, the types erased.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Metadata<A = unknown, E = unknown> extends ReadContract<A, E> {
  readonly args: Schema.Codec<unknown, unknown>
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  /** `wait`: a stale entry is never drawn; its read waits for the load. */
  readonly whenStale: "draw" | "wait"
}

/** Synchronous, typed read of another query's currently cached value in memory.
 *
 * @since 0.1.0
 * @category Data
 */
export type PlaceholderPeek = <OtherArgs, OtherA, OtherE, Acquire, Run>(
  query: Source<OtherArgs, OtherA, OtherE, Acquire, Run>,
  args: NoInfer<OtherArgs>,
) => Option.Option<OtherA>

/** Projects provisional client-only data from already-cached entries while the real fetch runs.
 *
 * @since 0.1.0
 * @category Data
 */
export type Placeholder<Args, A> = (context: {
  readonly args: Args
  readonly peek: PlaceholderPeek
}) => Option.Option<A>

/** A query's definition, with the type of its arguments that its codec and tags share.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Definition<Args = unknown, A = unknown, E = unknown> extends Metadata<A, E> {
  readonly args: Schema.Codec<Args, unknown>
  readonly tags: (args: Args) => ReadonlyArray<QueryTag>
  readonly placeholder?: Placeholder<Args, A>
}

/**
 * What every query is, whichever way it was made: its definition and schemas, its
 * fetcher, the services to acquire it, and those needed to run it. A route reads one with
 * `Route.query`; other code with `get`. `define` makes one whose fetch is its own, its
 * services read from where it is read; `Service` one whose fetcher a Layer provides.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Source<in out Args, in out A, in out E, out Acquire, out Run = Acquire> {
  readonly definition: Definition<Args, A, E>
  readonly args: Schema.Codec<Args, unknown, never, never>
  readonly success: Schema.Codec<A, unknown, never, never>
  readonly error: Schema.Codec<E, unknown, never, never>
  /** Its fetcher, and what running it asks for: the query's Layer, for a `Service`;
   * what its fetch reads, for one made with `define`. */
  readonly fetcher: Effect.Effect<Fetcher<Args, A, E, Run>, never, Acquire>
  /** What the store holds under one entry if it is fresh, or the load of it, once for
   * every reader: never a value past its time. */
  get(args: Args): Effect.Effect<A, E | InvalidQueryArgs, Acquire | Exclude<Run, Scope.Scope> | Cache | Loads>
  /** Expire one entry, including an explicit undefined accepted by its argument schema. */
  invalidate(args: Args): Effect.Effect<void, InvalidQueryArgs, Cache | Loads>
  /** Expire all entries of this query, including the ones currently on screen. */
  readonly invalidateAll: Effect.Effect<void, never, Cache | Loads>
  /** Read one entry again for a live feed. An answer under way still reaches the
   * screen, and one more read follows it. After a write use `invalidate`, which
   * rejects answers from before it.
   * @since 0.8.0
   */
  refresh(args: Args): Effect.Effect<void, InvalidQueryArgs, Cache | Loads>
  /** `refresh` for all entries of this query. Each one waits only for its own reads.
   * @since 0.8.0
   */
  readonly refreshAll: Effect.Effect<void, never, Cache | Loads>
  /** The store key if encoding succeeds synchronously. Use keyOfEffect to
   * wait for an asynchronous encoder or inspect InvalidQueryArgs. */
  keyOf(args: Args): DataKey | null
  keyOfEffect(args: Args): Effect.Effect<DataKey, InvalidQueryArgs>
}

/** A query made with `define`: its fetch its own, `R` what that fetch reads.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Defined<in out Name extends string, in out Args, in out A, in out E, out R> extends Source<
  Args,
  A,
  E,
  never,
  R
> {
  readonly name: Name
}

/** The type of a query class, as `Service` makes it.
 *
 * @since 0.1.0
 * @category Data
 */
export interface Query<in out Self, in out Name extends string, in out Args, in out A, in out E>
  extends
    Context.ServiceClass<Self, Name, Fetcher<Args, A, E, Cache | Loads | Scope.Scope>>,
    Source<Args, A, E, Self, Cache | Loads | Scope.Scope> {
  /** Provides the fetcher, from a function or an Effect that builds one once (and may
   * use services: they are captured as the Layer is built). A query built from others
   * `get`s them in its fetcher: their services are the Layer's, and the store is the
   * router's own, the one each read runs in, never one captured here. */
  toLayer<R = never, LE = never, LR = never>(
    build:
      | Fetcher<Args, A, E>
      | ((args: Args, fetch: Fetch) => Effect.Effect<A, E, R>)
      | Effect.Effect<(args: Args, fetch: Fetch) => Effect.Effect<A, E, R>, LE, LR>,
  ): Layer.Layer<Self, LE, Exclude<LR, Scope.Scope> | Exclude<Exclude<R, Cache | Loads>, Scope.Scope>>
}

/** Any query, its arguments' type erased: its metadata can be read, but reading it
 * with arguments needs the query itself.
 *
 * @since 0.1.0
 * @category Data
 */
export type Any = Omit<Source<never, unknown, unknown, unknown>, "args" | "definition"> & {
  readonly args: NoServices
  readonly definition: Metadata & { readonly tags: (args: never) => ReadonlyArray<QueryTag> }
}
