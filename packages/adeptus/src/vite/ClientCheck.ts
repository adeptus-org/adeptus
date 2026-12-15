import type { Layer } from "effect"
import type { ClientEndpoint } from "../core/query/QueryEndpoint"
import type { AnyRoute } from "../core/route/Route"
import type { Definition } from "../dom/Definition"

// What the generated browser entry composes from `src/app.ts`, as types: the app, the
// endpoints exported as `queries`, and `client.provide` built over their services.

type AppOf<M> = M extends { readonly app: infer A } ? A : M extends { readonly default: infer A } ? A : never

/** What the app's routes and pages need from the browser. */
type Needs<A> =
  A extends Definition<
    infer _Routes extends AnyRoute,
    infer Services,
    infer _Reads,
    infer PR,
    infer _Layouts extends AnyRoute,
    infer _Self
  >
    ? Services | PR
    : never

type Endpoints<M> = M extends { readonly queries: ReadonlyArray<infer Q> } ? Q : never

/** An endpoint the browser cannot read: one of a `Query.define`, with no client layer. */
type NotClient<M> = Exclude<Endpoints<M>, ClientEndpoint<never>>

/** The query services the generated transport provides. */
type Transported<M> = Endpoints<M> extends infer Q ? (Q extends ClientEndpoint<infer R> ? R : never) : never

type Provide<M> = M extends { readonly client: { readonly provide: infer L } } ? L : never
// Over a type parameter, so that no `client.provide` (never) provides and needs nothing.
type Outputs<L> = L extends Layer.Layer<infer P, infer _E, infer _R> ? P : never
type Inputs<L> = L extends Layer.Layer<infer _P, infer _E, infer R> ? R : never
type Provided<M> = Outputs<Provide<M>>
type ProvideNeeds<M> = Inputs<Provide<M>>

/** A service a route, page or `client.provide` uses that the browser entry does not provide. */
type Missing<M> = Exclude<Needs<AppOf<M>>, Provided<M> | Transported<M>> | Exclude<ProvideNeeds<M>, Transported<M>>

/**
 * `"ok"` when the browser entry generated from `src/app.ts` has every service its
 * routes and pages read, or a type that names what is wrong: an exported query the
 * browser cannot read, or the services missing from `client.provide`. `adeptus sync`
 * writes `src/.adeptus/client.check.ts`, which `tsc` checks against it.
 *
 * @since 0.2.0
 * @category Hosting
 */
export type ClientCheck<M> = [NotClient<M>] extends [never]
  ? [Missing<M>] extends [never]
    ? "ok"
    : {
        readonly "The browser has no layer for these services. Provide them with client.provide in src/app.ts, or read them in a server-only query": Missing<M>
      }
  : {
      readonly "Only Query.Service endpoints can be exported as queries: the browser has no layer for this one": NotClient<M>
    }
