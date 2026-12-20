import type { Types } from "effect"
import type { HrefEncoderError, InvalidRouteParams, InvalidSearch, RouteNotMounted } from "../errors"
import type { AnyRoute, ParamsOf, SearchOf } from "./Shapes"

// Only a tree knows which layout fields an address also has to encode.
type LayoutSearch<R> = R extends { readonly "~layoutSearch"?: () => infer S } ? S : {}
type AddressSearch<R> = SearchOf<R> & LayoutSearch<R>

/** What a link takes for the query: nothing without a `search` schema, an optional
 * `{ search }` when every field of it is optional, a required one otherwise. */
export type SearchOption<Search> = [keyof Search] extends [never]
  ? []
  : {} extends Search
    ? [options?: { readonly search?: Search }]
    : [options: { readonly search: Search }]

/** What a link takes after the route. A mounted route carries the search
 * fields required by its layouts in addition to its own.
 *
 * @since 0.1.0
 * @category Routing
 */
export type HrefArgs<Rt> = Rt extends unknown
  ? [keyof ParamsOf<Rt>] extends [never]
    ? SearchOption<AddressSearch<Rt>>
    : [params: ParamsOf<Rt>, ...SearchOption<AddressSearch<Rt>>]
  : never

/** A complete address for one known descriptor, distributed over a union of routes.
 * A generic helper can forward its own `HrefInput<R>` with `tree.href<R>(...input)`.
 *
 * @since 0.1.0
 * @category Routing
 */
export type HrefInput<R extends AnyRoute> = R extends { readonly "~types": unknown }
  ? readonly [route: R, ...args: HrefArgs<R>]
  : never

type Inherited<Routes> = Routes extends unknown ? ("~layoutSearch" extends keyof Routes ? Routes : never) : never
// Two unnamed descriptors can have the same structural type. A link must
// then satisfy the search fields of every possible enclosing layout.
type InheritedSearch<Routes, R> = Types.UnionToIntersection<LayoutSearch<Extract<Routes, R>>>
type InputAt<Routes, R extends AnyRoute> = string extends R["id"]
  ? HrefInput<R>
  : [Inherited<Routes>] extends [never]
    ? HrefInput<R>
    : R extends { readonly id: undefined }
      ? readonly [route: R, ...args: HrefArgs<R & { readonly "~layoutSearch"?: () => InheritedSearch<Routes, R> }>]
      : R extends { readonly "~types": unknown }
        ? readonly [route: R, ...args: HrefArgs<Extract<Routes, { readonly id: R["id"] }>>]
        : never

/** Each possible descriptor has to accept the supplied arguments. */
type RejectingRoutes<Routes, R, Args extends Array<unknown>> = R extends AnyRoute
  ? [R, ...Args] extends InputAt<Routes, R>
    ? never
    : R
  : never

type CheckedHrefInput<Routes, Input extends [AnyRoute, ...Array<unknown>]> = Input extends [infer R, ...infer Args]
  ? [RejectingRoutes<Routes, R, Args>] extends [never]
    ? Input
    : never
  : never

/** What a link that does not compile is checked against, so the compiler says what is
 * wrong with it: a route the tree does not mount is named, and a single route's wrong
 * params or search are set against the ones it takes. */
type Expected<Routes extends AnyRoute, Input extends [AnyRoute, ...Array<unknown>]> = [Input[0]] extends [Routes]
  ? Types.IsUnion<Input[0]> extends true
    ? CheckedHrefInput<Routes, Input>
    : Input extends [AnyRoute, unknown, ...Array<unknown>]
      ? InputAt<Routes, Input[0]> extends readonly [AnyRoute]
        ? { readonly "This page takes no params or search. Use page.href(page) without the extra argument": never }
        : InputAt<Routes, Input[0]>
      : InputAt<Routes, Input[0]>
  : readonly [route: { readonly "a page this app does not mount": Input[0]["id"] }, ...args: Array<unknown>]

/** A single descriptor gets contextual parameter and search types. A union may be
 * forwarded as complete tuples, or used directly with arguments valid for every route. */
export interface HrefBuilder<Routes extends AnyRoute, Out> {
  <R extends Routes>(...input: InputAt<Routes, R>): Out
  <const Input extends [AnyRoute, ...Array<unknown>]>(...input: Input & NoInfer<Expected<Routes, Input>>): Out
}

/** Why an address could not be built: a param or a query field the route's schema
 * would not encode, one that makes no path segment, or a route the tree does not mount.
 *
 * @since 0.1.0
 * @category Routing
 */
export type HrefError = InvalidRouteParams | InvalidSearch | HrefEncoderError | RouteNotMounted
