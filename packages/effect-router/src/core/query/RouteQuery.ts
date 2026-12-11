import { Effect, Option, Predicate } from "effect"
import type { Scope } from "effect"
import type { InvalidQueryArgs } from "../errors"
import type { ResourceState } from "../ResourceState"
import * as Query from "./Query"
import type { QueryTag } from "./Tag"
import type { Cache } from "../cache/CachePort"
import type { Loads } from "../loads/Loads"

const BoundQuery: unique symbol = Symbol("effect-router/RouteQuery")

/**
 * A route's data read from a query: the query and the arguments one address asks it
 * with. What a route's `load` may return: the key, the freshness and the tags are then
 * the query's, never the route's.
 */
export interface RouteQuery<A, E, R> {
  readonly [BoundQuery]: true
  readonly _tag: "RouteQuery"
  readonly source: { readonly definition: Query.Metadata<A, E> }
  readonly tags: () => ReadonlyArray<QueryTag>
  readonly placeholder: (peek: Query.PlaceholderPeek) => Option.Option<A>
  readonly fetch: (options: Query.Fetch) => Effect.Effect<A, E, R | Scope.Scope>
  readonly read: () => Effect.Effect<{ readonly data: A; readonly keep: boolean }, E | InvalidQueryArgs, R | Cache | Loads>
  readonly args: unknown
}

/** Cacheable answers share the query name and the same runtime data contract. */
export const sameQueryData = (a: Query.Metadata, b: Query.Metadata) =>
  a.name === b.name && a.success.ast === b.success.ast

/** A decoded failure also requires the receiving query's error contract. */
export const sameQueryContract = (a: Query.Metadata, b: Query.Metadata) =>
  sameQueryData(a, b) && a.error.ast === b.error.ast

/** Any route's query, its own types erased: what the router reads. */
export type AnyRouteQuery = RouteQuery<unknown, unknown, unknown>

// Keep the exact query selected for this published state, including its codecs and
// arguments. A later render may reuse a template or the route may rebind the name.
type Shown = ResourceState<unknown, unknown>
const boundQueries = new WeakMap<Shown, AnyRouteQuery>()
export const boundResource = (query: AnyRouteQuery, state: Shown): Shown => {
  // Freeze only the router's tags and fields. The application's payload keeps its own contract.
  if (state._tag === "Failed") Object.freeze(state.error)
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
 */
export const query = <Args, A, E, Acquire, Run>(
  source: Query.Source<Args, A, E, Acquire, Run>,
  args: NoInfer<Args>,
): RouteQuery<A, E, Acquire | Run> => ({
  [BoundQuery]: true,
  _tag: "RouteQuery",
  source,
  args,
  tags: () => source.definition.tags(args),
  placeholder: (peek) => source.definition.placeholder ? source.definition.placeholder({ args, peek }) : Option.none(),
  fetch: (options) => Effect.flatMap(source.fetcher, (fetcher) => fetcher(args, options)),
  read: () => Effect.flatMap(source.fetcher, (fetcher) => Query.read(source.definition, args, fetcher, { force: false, lends: true })),
})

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
export const invalidatedName = (named: Invalidated): Effect.Effect<string, InvalidQueryArgs> => {
  if (Predicate.isString(named)) return Effect.succeed(named)
  if (isRouteQuery(named)) return Query.entryKey(named.source.definition, named.args)
  return Effect.succeed(Query.tagOf(named.definition.name))
}
