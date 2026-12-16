import { Duration, Match as Matching, Option, Predicate, Schema } from "effect"
import type { Layer } from "effect"
import type { RouteId } from "../Ids"
import { checkErrorStatus } from "../ErrorStatus"
import { withGroups } from "../query/Tag"
import { buildAction } from "./Actions"
import type { Actions } from "./Actions"
import { encoder } from "./Encoder"
import { searchDecoder } from "./Search"
import type { Values } from "./Schemas"
import type { MountedProvider } from "./BranchSpec"
import * as Keys from "./Keys"
import * as Loader from "./Loader"
import { RouteDescriptor } from "./Mount"
import type { MountPoint } from "./Mount"
import * as Queries from "./Queries"
import type { ParamsSchema, SearchSchema } from "./Schemas"
import { routeResources } from "./Shapes"
import type { AnyRoute, DefinedRoute, MountedRoute } from "./Shapes"
import type {
  ClientLoad,
  ClientOnly,
  ErasedSpec,
  LoadFailure,
  Resources,
  RouteBehavior,
  RouteOptions,
  ServerOf,
  SsrPolicy,
} from "./Spec"
import type { Redirect } from "./Redirect"

// A route's declaration made a descriptor: what an address loads and how, with no
// address of its own, and what it becomes mounted at a path of a tree.

export type NoLoad<T> = Omit<T, "load" | "query" | "ssr"> & {
  readonly load?: never
  readonly query?: never
}

const DEFAULT_STALE = /*#__PURE__*/ Duration.seconds(30)

/**
 * A route: what an address loads and how, with no address of its own. Its params
 * schema names the params of the path it is mounted at, its layouts' included; the
 * app's tree (`Route.tree`, `WebRouter.define`) gives it that path and its place, and
 * checks the two agree.
 *
 * @example
 * ```ts
 * import { Query, Route } from "@adeptus/core"
 * import { Effect, Schema } from "effect"
 *
 * const Project = Schema.Struct({ id: Schema.String, name: Schema.String })
 *
 * const ProjectById = Query.define("demo/ProjectById", {
 *   args: { id: Schema.String },
 *   success: Project,
 *   fetch: ({ id }) => Effect.succeed({ id, name: "Adeptus" }),
 * })
 *
 * export const project = Route.define({
 *   params: Schema.Struct({ id: Schema.String }),
 *   query: ({ params }) => Route.query(ProjectById, { id: params.id }),
 * })
 * ```
 *
 * @since 0.1.0
 * @category Routing
 */
export const define = /*#__PURE__*/ declarations()

// All policies share one descriptor implementation after the call checks its callbacks.
export type Declare = RouteDeclarations<ClientOnly> & RouteDeclarations<ClientLoad> & RouteDeclarations<SsrPolicy>
function declarations(): Declare
function declarations(): unknown {
  return (options: ErasedSpec) => descriptor(options, options)
}

interface RouteDeclarations<Policy extends SsrPolicy> {
  <
    const Id extends RouteId | undefined = undefined,
    Data extends null = null,
    const S extends ParamsSchema | undefined = undefined,
    const SS extends SearchSchema | undefined = undefined,
    Res extends Resources = {},
    Acts extends Actions = {},
    GE = never,
    GR = never,
    P extends Layer.Any = never,
  >(
    spec: NoLoad<RouteOptions<Id, S, SS, Data, never, never, Res, Acts, GE, GR, P, Policy>> & Policy,
  ): DefinedRoute<S, Id, Data, never, never, Res, Acts, SS, GE, GR, P, ServerOf<Policy>>
  <
    Data,
    const Id extends RouteId | undefined = undefined,
    const S extends ParamsSchema | undefined = undefined,
    const SS extends SearchSchema | undefined = undefined,
    E = never,
    R = never,
    Res extends Resources = {},
    Acts extends Actions = {},
    GE = never,
    GR = never,
    P extends Layer.Any = never,
    PublicError = Exclude<E, Redirect>,
  >(
    spec: RouteOptions<Id, S, SS, Data, E, R, Res, Acts, GE, GR, P, Policy, PublicError>,
  ): DefinedRoute<S, Id, Data, LoadFailure<E, PublicError>, R, Res, Acts, SS, GE, GR, P, ServerOf<Policy>>
}

/** Shared construction after the declaration's callbacks have been checked against their schemas. */
export function descriptor(options: ErasedSpec, behavior: RouteBehavior, metadata: object = {}): AnyRoute {
  // Snapshot the policy and its authorization together, including prototype
  // methods. Keep originals on the descriptor for hot replacement.
  const {
    ssr,
    guard: authorize,
    provides: provider,
    query,
    load,
    resources: deferred,
    onLoadError,
    commit,
    persist,
  } = behavior
  const { id, params, search, actions } = options
  const spec = {
    id,
    params,
    search,
    actions,
    ssr,
    guard: authorize,
    provides: provider,
    query,
    resources: deferred,
    onLoadError,
    commit,
    persist,
  }
  const loader = Loader.options(load, behavior, ssr)
  const source = Object.freeze(Queries.sourceOf(loader, query?.bind(behavior)))
  const policy = Matching.valueTags(source, {
    Empty: () => ({ success: Schema.Null, error: Schema.Never, render: ssr !== false, staleTime: Duration.infinity }),
    Query: () => ({ success: undefined, error: Schema.Never, render: ssr !== false, staleTime: DEFAULT_STALE }),
    Effect: ({ loader }) => ({
      success: loader.success,
      error: loader.error ?? Schema.Never,
      render: ssr === true,
      staleTime: loader.staleTime ?? DEFAULT_STALE,
    }),
  })
  checkErrorStatus(policy.error, "Route.define", spec.id ?? "the loader's error")
  // What the route leaves unsaid, said once.
  const paramsSchema = Option.fromNullishOr(spec.params)
  const guard = Option.fromUndefinedOr(authorize?.bind(behavior))
  const provides = Option.map(Option.fromUndefinedOr(spec.provides), (source): MountedProvider =>
    Matching.value(source).pipe(
      Matching.when(Predicate.isFunction, (factory) => factory.bind(behavior)),
      Matching.orElse((layer) => () => layer),
    ),
  )
  const tags = withGroups(loader?.tags?.bind(loader.receiver) ?? (() => []))
  const resources = deferred?.bind(behavior) ?? (() => ({}))
  const actionsOf = Object.freeze({ ...spec.actions?.call(behavior, { action: buildAction }) })
  const placementOf = Matching.value(spec.onLoadError ?? "origin").pipe(
    Matching.when(Predicate.isFunction, (decide) => decide.bind(behavior)),
    Matching.orElse((placement) => () => placement),
  )
  const keys = Keys.make({ loader, success: policy.success, search: spec.search, source, owner: () => route })

  /** The route at a path of a tree, with the routes under it. */
  const mount = (point: MountPoint): MountedRoute => {
    const { id, path, role, children, search } = point
    return {
      id,
      descriptor: route,
      dataSchema: policy.success,
      transport: Option.fromUndefinedOr(policy.success).pipe(
        Option.filter(() => policy.render),
        Option.map((success) => ({ name: `router/loader/${id}`, success, error: policy.error })),
        Option.getOrUndefined,
      ),
      ssr,
      path,
      params: spec.params,
      decodeSearch: searchDecoder(path, spec.search),
      staleMillis: Duration.toMillis(policy.staleTime),
      freshness: loader?.freshness ?? "staleTime",
      commitWhen: spec.commit ?? "when-ready",
      // A query's data is kept with its own schema, unless the route names another.
      persists: spec.persist === true,
      source,
      placementOf,
      tagsOf: (params: Values, data: unknown, search: Values) => tags({ params, search, data }),
      actionsOf,
      keyOf: keys.forMount(point),
      resourcesOf: resources,
      role,
      children,
      guard,
      provides,
      ...encoder(path, paramsSchema, search),
    }
  }

  const route = Object.assign(new RouteDescriptor(mount), {
    // Page metadata and form contracts are installed under symbol keys.
    ...metadata,
    ...spec,
    load: Loader.direct(source),
    ...Option.match(Option.fromUndefinedOr(spec.id), { onNone: () => ({}), onSome: keys.direct }),
    [routeResources]: resources,
  })
  Object.freeze(route)
  return route
}
