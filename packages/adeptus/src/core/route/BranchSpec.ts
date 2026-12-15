import type { Effect, Layer, Scope, Tracer } from "effect"
import type { Redirect } from "./Redirect"
import type { Values } from "./Schemas"

/** A guard and a query both receive the decoded address.
 *
 * @since 0.1.0
 * @category Data
 */
export interface QueryContext<Params extends Values = Values, Search extends Values = Values> {
  readonly params: Params
  /** The query, decoded with the route's `search` schema: `{}` without one. */
  readonly search: Search
  readonly url: URL
}

/** Guards have no output. The explicit union also rejects value-returning
 * callbacks that TypeScript permits in a context expecting bare void. */
export type Guard<Params extends Values, Search extends Values, E, R> = (
  address: QueryContext<Params, Search>,
) => Effect.Effect<void | undefined, E, R>

/** Only parameters that identify this level can determine its Layer. */
export type LayerFactory<Params extends Values, L extends Layer.Any> = (input: { readonly params: Params }) => L

export type MountedGuard = Guard<Values, Values, unknown, unknown>
export type MountedLayer = Layer.Layer<never, unknown, unknown>
export type MountedProvider = LayerFactory<Values, MountedLayer>

/** An address can select one of several Layers. Only services provided by
 * every variant can satisfy the requirements of a consumer. */
type Missing<L extends Layer.Any, Services> = L extends Layer.Any ? Exclude<Services, Layer.Success<L>> : never
export type Provided<L extends Layer.Any> = Exclude<
  Layer.Success<L>,
  Missing<L, Layer.Success<L>> | Scope.Scope | Tracer.ParentSpan
>

export type RouteError<E, GuardError, L extends Layer.Any> = Exclude<E | GuardError | Layer.Error<L>, Redirect>
