import type { Types } from "effect"
import type { HrefEncoderError, InvalidRouteParams, InvalidSearch, RouteNotMounted } from "../errors"
import type { AnyRoute, ParamsOf, SearchOf } from "./Shapes"

// What a link to a route takes, typed by the route alone, wherever it is mounted.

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
