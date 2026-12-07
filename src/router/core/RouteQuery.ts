import { Predicate } from "effect"
import type * as Query from "./Query"

/**
 * A route's data read from a query: the query and the arguments one address asks it
 * with. What a route's `load` may return: the key, the freshness and the tags are then
 * the query's, never the route's.
 */
export interface RouteQuery<A, E, R> {
  readonly _tag: "RouteQuery"
  readonly source: Query.Source<any, A, E, R>
  readonly args: unknown
}

/** Any route's query, its own types erased: what the router reads. */
export type AnyRouteQuery = RouteQuery<unknown, unknown, unknown>

/**
 * The data of a route, read from a query: `load: ({ params }) => Route.query(ProjectById, { id: params.id })`.
 * Its context types `params` and `search` with the route's own schemas, and the
 * arguments are checked against the query's `args` schema. Building it runs nothing:
 * the router reads which entry an address needs before any load, and reads it through
 * the store as any route's data, under the entry's key.
 */
export const query = <Args, A, E, R>(
  source: Query.Source<Args, A, E, R>,
  args: NoInfer<Args>,
): RouteQuery<A, E, R> => ({ _tag: "RouteQuery", source, args })

export const isRouteQuery = (value: unknown): value is AnyRouteQuery =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "_tag") && value._tag === "RouteQuery"
