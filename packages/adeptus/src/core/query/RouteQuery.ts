import { Effect, Match, Option, Predicate, Schema } from "effect"
import type { Scope } from "effect"
import { constVoid } from "effect/Function"
import type { InvalidQueryArgs } from "../errors"
import type { ResourceState } from "../ResourceState"
import * as Query from "./Query"
import type { QueryTag } from "./Tag"
import type { Cache } from "../cache/CachePort"
import type { Loads } from "../loads/Loads"

const BoundQuery: unique symbol = Symbol("adeptus/RouteQuery")

/** Initial delivery of a deferred query. HTTP freshness and retention apply independently. */
export const ResourceDelivery = Schema.Literals(["auto", "client", "hydrate-no-store"])
export type ResourceDelivery = typeof ResourceDelivery.Type

/**
 * A route's data read from a query: the query and the arguments one address asks it
 * with. What a route's `load` may return: the key, the freshness and the tags are then
 * the query's, never the route's.
 */
export interface QueryBinding<A, E, R> {
  readonly delivery: ResourceDelivery
  readonly [BoundQuery]: true
  readonly _tag: "RouteQuery"
  readonly source: { readonly definition: Query.Metadata<A, E> }
  readonly tags: () => ReadonlyArray<QueryTag>
  readonly placeholder: (peek: Query.PlaceholderPeek) => Option.Option<A>
  readonly fetch: (options: Query.Fetch) => Effect.Effect<A, E, R | Scope.Scope>
  readonly read: () => Effect.Effect<{ readonly data: A; readonly keep: boolean }, E | InvalidQueryArgs, R | Cache | Loads>
  readonly args: unknown
}

/** Only automatic delivery is valid for a blocking loader. */
export interface RouteQuery<A, E, R> extends QueryBinding<A, E, R> {
  readonly delivery: "auto"
}

/** Cacheable answers share the query name and the same runtime data contract. */
export const sameQueryData = (a: Query.Metadata, b: Query.Metadata) =>
  a.name === b.name && a.success.ast === b.success.ast

/** A decoded failure also requires the receiving query's error contract. */
export const sameQueryContract = (a: Query.Metadata, b: Query.Metadata) =>
  sameQueryData(a, b) && a.error.ast === b.error.ast

/** Any route's query, its own types erased: what the router reads. */
export type AnyRouteQuery = QueryBinding<unknown, unknown, unknown>

export const readsOnServer = (query: AnyRouteQuery) => query.delivery !== "client"
export const allowsNoStore = (query: AnyRouteQuery) => query.delivery === "hydrate-no-store"

// Keep the exact query selected for this published state, including its codecs and
// arguments. A later render may reuse a template or the route may rebind the name.
type Shown = ResourceState<unknown, unknown>
const boundQueries = new WeakMap<Shown, AnyRouteQuery>()
const freezeError = Match.type<Shown>().pipe(
  Match.tag("Failed", ({ error }) => Object.freeze(error)),
  Match.orElse(constVoid),
)
export const boundResource = (query: AnyRouteQuery, state: Shown): Shown => {
  // Freeze only the router's tags and fields. The application's payload keeps its own contract.
  freezeError(state)
  boundQueries.set(state, query)
  return Object.freeze(state)
}
export const queryOfResource = (state: Shown) => boundQueries.get(state)

/**
 * The data of a route, read from a query: `load: ({ params }) => Route.query(ProjectById, { id: params.id })`.
 * Its context types `params` and `search` with the route's own schemas, and the
 * arguments are checked against the query's `args` schema. Building it runs nothing:
 * the router reads which entry an address needs before any load, and reads it through
 * the store as any route's data, under the entry's key.
 *
 * Delivery defaults to `"auto"`. In `resources`, `{ delivery: "client" }` skips the
 * SSR read. With `{ delivery: "hydrate-no-store" }` a no-store success can reach
 * the initial readers through private HTML. Every encoded field is visible in
 * the document. Cacheable responses keep their normal freshness rules.
 */
export function query<Args, A, E, Acquire, Run>(
  source: Query.Source<Args, A, E, Acquire, Run>, args: NoInfer<Args>,
): RouteQuery<A, E, Acquire | Run>
export function query<Args, A, E, Acquire, Run, const D extends ResourceDelivery>(
  source: Query.Source<Args, A, E, Acquire, Run>, args: NoInfer<Args>, options: { readonly delivery: D },
): QueryBinding<A, E, Acquire | Run> & { readonly delivery: D }
export function query<Args, A, E, Acquire, Run>(
  source: Query.Source<Args, A, E, Acquire, Run>, args: NoInfer<Args>, options?: { readonly delivery: ResourceDelivery },
): QueryBinding<A, E, Acquire | Run> {
  return {
    delivery: options?.delivery ?? "auto",
    [BoundQuery]: true,
    _tag: "RouteQuery",
    source,
    args,
    tags: () => source.definition.tags(args),
    placeholder: (peek) => Option.flatMap(Option.fromUndefinedOr(source.definition.placeholder), placeholder => placeholder({ args, peek })),
    fetch: (options) => Effect.flatMap(source.fetcher, (fetcher) => fetcher(args, options)),
    read: () => Effect.flatMap(source.fetcher, (fetcher) => Query.read(source.definition, args, fetcher, { force: false, lends: true })),
  }
}

export const isRouteQuery = (value: unknown): value is AnyRouteQuery =>
  Predicate.hasProperty(value, BoundQuery) && value[BoundQuery] === true

/**
 * What an action says it made old (`invalidates`): a query, which is every entry of
 * it; a query with its arguments (`Route.query(ProjectById, { id })`), which is that
 * entry; or a typed `QueryTag` (`Query.tag(...)`). Plain strings are refused so a typo
 * never fails silently.
 */
export type Invalidated = QueryTag | AnyRouteQuery | { readonly definition: Query.Metadata; readonly invalidate: (args?: never) => unknown }

/** The key or the tag an action named: what the store is told is old. */
export const invalidatedName = (named: Invalidated): Effect.Effect<string, InvalidQueryArgs> =>
  Match.value(named).pipe(
    Match.when(Predicate.isString, name => Effect.succeed(name)),
    Match.when(isRouteQuery, binding => Query.entryKey(binding.source.definition, binding.args)),
    Match.orElse(source => Effect.succeed(Query.tagOf(source.definition.name))),
  )
