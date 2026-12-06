import { Option, Predicate, Schema } from "effect"
import type { Effect, Stream } from "effect"
import type { AsyncResult } from "effect/reactivity"
import { Query } from "effect/ui"
import type { Values } from "./Route"

/**
 * What the router asks of a query of `effect/ui`: a class made by `Query.Service`,
 * read through its statics. Its cache (`Query.layer()`) holds the data, decides when
 * it is fresh, shares one fetch among every reader and answers to `invalidate`:
 * the router keeps no copy of it in its own store, so there is one policy for it.
 */
export interface QuerySource<Args, A, E, R> extends Query.Query<Args, A, E> {
  /** The query's name: what keys its data on screen. */
  readonly key: string
  readonly args: Query.Service.NoServices
  readonly success: Schema.Codec<A, unknown>
  readonly get: (args: Args) => Effect.Effect<A, E, R>
  readonly changes: (args: Args) => Stream.Stream<AsyncResult.AsyncResult<A, E>, never, R>
  // `R` holds the query's cache too, since `get` needs it: a route that reads a
  // query asks for both, so whoever builds the router provides them.
  readonly invalidate: (args?: Args) => Effect.Effect<void, never, Query.Cache | R>
  readonly peek: (args: Args) => Effect.Effect<AsyncResult.AsyncResult<A, E>, never, Query.Cache | R>
  readonly patch: (args: Args, f: (value: A) => A) => Query.Patch<Query.Query<Args, A, E>>
}

/** What a route's query is asked with: the address, decoded. */
export interface QueryContext<Params, Search> {
  readonly params: Params
  readonly search: Search
  readonly url: URL
}

/**
 * A route's data read from a query: the query and the arguments an address asks it
 * with. Given as a route's `load`, the key, the freshness and the tags are the
 * query's, never the route's.
 */
export interface RouteQuery<Params, Search, A, E, R> {
  readonly _tag: "RouteQuery"
  readonly source: QuerySource<any, A, E, R>
  readonly args: (context: QueryContext<Params, Search>) => unknown
}

/** Any route's query, its own types erased: what the router reads. */
export type AnyRouteQuery = RouteQuery<Values, Values, unknown, unknown, any>

/**
 * The data of a route, read from a query: `load: Route.query(ProjectById, ({ params }) => ({ id: params.id }))`.
 * The router reads it straight from the query's cache, and follows its entry while
 * the screen shows it: an invalidation or a write reaches the page, and its layouts,
 * in place.
 */
export const query = <Args, A, E, R, Params = any, Search = any>(
  source: QuerySource<Args, A, E, R>,
  args: (context: QueryContext<Params, Search>) => NoInfer<Args>,
): RouteQuery<Params, Search, A, E, R> => ({ _tag: "RouteQuery", source, args })

export const isRouteQuery = (load: unknown): load is AnyRouteQuery =>
  Predicate.isObject(load) && Predicate.hasProperty(load, "_tag") && load._tag === "RouteQuery"

/** An entry's key, as the router keys data: the query's name and its arguments,
 * encoded as JSON. Null when they do not encode, which their types already ruled out. */
export const entryKey = (source: AnyRouteQuery["source"], args: unknown): string | null =>
  Option.match(Schema.encodeUnknownOption(Schema.toCodecJson(source.args))(args), {
    onNone: () => null,
    onSome: (encoded) => `query:${source.key}:${JSON.stringify(encoded)}`,
  })

/** One optimistic change of an action, as a `Query.Patch` of the entry it shows over:
 * applied with `Query.applyPatches`, the function the query's cache calls itself. */
export const applyPatch = (
  source: AnyRouteQuery["source"],
  args: unknown,
  patch: Query.Patch,
  value: unknown,
): unknown => Query.applyPatches([patch], source, args, value)
