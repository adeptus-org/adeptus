import { Duration, Effect, Match as Matching, Option, Predicate, Schema } from "effect"
import type { Layer } from "effect"
import type { RouteId } from "../Ids"
import type { LoadFailed } from "../errors"
import * as Query from "../query/Query"
import { query as routeQuery } from "../query/RouteQuery"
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
import type { ErasedSpec, Resources, RouteOptions, SourceKind } from "./Spec"

// A route's declaration made a descriptor: what an address loads and how, with no
// address of its own, and what it becomes mounted at a path of a tree.

export type NoLoad<T> = Omit<
  T,
  "load" | "query" | "dataSchema" | "key" | "tags" | "freshness" | "staleTime" | "ssr" | "errorSchema"
> & { readonly load?: never; readonly query?: never }

const DEFAULT_STALE = /*#__PURE__*/ Duration.seconds(30)

/** Built-in SSR-ready no-op query used when a route declares no data source. */
const EmptyRouteData = Query.define("router/EmptyRouteData", {
  success: Schema.Null,
  error: Schema.Never,
  staleTime: Duration.infinity,
  fetch: () => Effect.succeed(null),
})
const emptyLoad = () => routeQuery(EmptyRouteData, {})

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
// A route with no data first: a mistake in a route that loads is then told by the
// overload of loads, the last one, which names what is wrong with its source.
export function define<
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
  spec: NoLoad<RouteOptions<Id, S, SS, Data, never, never, Res, Acts, GE, GR, P, undefined>>,
): DefinedRoute<S, Id, Data, never, never, Res, Acts, SS, GE, GR, P>
export function define<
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
  Kind extends SourceKind = undefined,
>(
  spec: RouteOptions<Id, S, SS, Data, E, R, Res, Acts, GE, GR, P, Kind>,
): DefinedRoute<S, Id, Data, E, R, Res, Acts, SS, GE, GR, P, Kind extends true | "RouteQuery" ? true : false>
export function define(options: ErasedSpec): unknown {
  return descriptor(options)
}

/** Shared construction after the declaration's callbacks have been checked against their schemas. */
export function descriptor(options: ErasedSpec): AnyRoute {
  const spec = Object.freeze({ ...options })
  // What the route leaves unsaid, said once.
  const paramsSchema = Option.fromNullishOr(spec.params)
  const guard = Option.fromUndefinedOr(spec.guard)
  const provides = Option.map(Option.fromUndefinedOr(spec.provides), (source): MountedProvider =>
    Matching.value(source).pipe(
      Matching.when(Predicate.isFunction, (factory) => factory),
      Matching.orElse((layer) => () => layer),
    ),
  )
  const tags = withGroups(spec.tags ?? (() => []))
  const resources = spec.resources ?? (() => ({}))
  const actionsOf = Object.freeze({ ...(spec.actions ?? (() => ({})))({ action: buildAction }) })
  const placementOf = Matching.value(spec.onLoadError ?? "origin").pipe(
    Matching.when(Predicate.isFunction, (decide) => decide),
    Matching.orElse((placement) => () => placement),
  )
  const statusOf = Option.match(Option.fromUndefinedOr(spec.errorStatus), {
    onNone: () => Option.none,
    onSome: (decide) => Option.liftNullishOr(({ error }: LoadFailed) => decide(error)),
  })
  const source = Object.freeze(Queries.sourceOf(spec, emptyLoad))
  const keys = Keys.make({ spec, source, owner: () => route })

  /** The route at a path of a tree, with the routes under it. */
  const mount = (point: MountPoint): MountedRoute => {
    const { id, path, role, children, search } = point
    return {
      id,
      descriptor: route,
      dataSchema: spec.dataSchema,
      transport:
        spec.ssr && spec.dataSchema ? { success: spec.dataSchema, error: spec.errorSchema ?? Schema.Never } : undefined,
      path,
      params: spec.params,
      decodeSearch: searchDecoder(path, spec.search),
      staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
      freshness: spec.freshness ?? "staleTime",
      commitWhen: spec.commit ?? "when-ready",
      // A query's data is kept with its own schema, unless the route names another.
      persists: spec.persist === true,
      source,
      placementOf,
      statusOf,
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
    ...spec,
    id: spec.id,
    params: spec.params,
    search: spec.search,
    load: Loader.direct(source),
    ...Option.match(Option.fromUndefinedOr(spec.id), { onNone: () => ({}), onSome: keys.direct }),
    [routeResources]: resources,
  })
  Object.freeze(route)
  return route
}
