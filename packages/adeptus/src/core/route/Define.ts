import { Duration, Effect, Match as Matching, Option, Predicate, Result, Schema } from "effect"
import type { Layer } from "effect"
import * as Query from "../query/Query"
import { query as routeQuery } from "../query/RouteQuery"
import { buildAction } from "./Actions"
import type { Actions } from "./Actions"
import { encoder } from "./Encoder"
import type { Values } from "./Schemas"
import type { MountedProvider } from "./BranchSpec"
import * as Keys from "./Keys"
import * as Loader from "./Loader"
import { RouteDescriptor } from "./Mount"
import type { MountRole } from "./Mount"
import * as Queries from "./Queries"
import type { ParamsSchema, SearchSchema } from "./Schemas"
import { routeResources } from "./Shapes"
import type { DefinedRoute, MountedRoute } from "./Shapes"
import type { ErasedSpec, Resources, RouteOptions, SourceKind } from "./Spec"

// A route's declaration made a descriptor: what an address loads and how, with no
// address of its own, and what it becomes mounted at a path of a tree.

type NoLoad<T> = Omit<T, "load" | "query" | "dataSchema" | "key" | "tags" | "freshness" | "staleTime" | "ssr" | "errorSchema"> & { readonly load?: never; readonly query?: never }

const DEFAULT_STALE = Duration.seconds(30)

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
 * ```ts
 * export const project = Route.define({
 *   id: "project",
 *   params: Schema.Struct({ id: ProjectId }),
 *   query: ({ params }) => Route.query(ProjectById, { id: params.id }),
 * })
 * ```
 */
export function define<
  const Id extends string,
  Data,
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
export function define<
  const Id extends string,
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
export function define(options: ErasedSpec): unknown {
  const spec = Object.freeze({ ...options })
  // What the route leaves unsaid, said once.
  const paramsSchema = Option.fromNullishOr(spec.params)
  const guard = Option.fromUndefinedOr(spec.guard)
  const provides = Option.map(Option.fromUndefinedOr(spec.provides), (source): MountedProvider =>
    Matching.value(source).pipe(
      Matching.when(Predicate.isFunction, (factory) => factory),
      Matching.orElse((layer) => () => layer),
    ))
  const tags = spec.tags ?? (() => [])
  const resources = spec.resources ?? (() => ({}))
  const actionsOf = Object.freeze({ ...(spec.actions ?? (() => ({})))({ action: buildAction }) })
  const placementOf = Matching.value(spec.onLoadError ?? "origin").pipe(
    Matching.when(Predicate.isFunction, (decide) => decide),
    Matching.orElse((placement) => () => placement),
  )
  const source = Object.freeze(Queries.sourceOf(spec, emptyLoad))
  const keys = Keys.make({ spec, source, owner: () => route })

  /** The route at a path of a tree, with the routes under it. */
  const mount = (path: string, role: MountRole, children: ReadonlyArray<MountedRoute>, search: ReadonlyArray<SearchSchema>): MountedRoute => {
    return {
      id: spec.id,
      descriptor: route,
      dataSchema: spec.dataSchema,
      transport: spec.ssr && spec.dataSchema
        ? { success: spec.dataSchema, error: spec.errorSchema ?? Schema.Never }
        : undefined,
      path,
      params: spec.params,
      search: spec.search,
      staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
      freshness: spec.freshness ?? "staleTime",
      commitWhen: spec.commit ?? "when-ready",
      // A query's data is kept with its own schema, unless the route names another.
      persists: spec.persist === true,
      source,
      placementOf,
      tagsOf: (params: Values, data: unknown, search: Values) => tags({ params, search, data }),
      actionsOf,
      keyOf: keys.forMount(path, role),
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
    params: spec.params,
    search: spec.search,
    load: Loader.direct(source),
    cacheKeyResult: keys.cacheKeyResult,
    // The synchronous facade: it throws what the Result says.
    cacheKey: (address: { params: Values; search?: Values; url: URL }) => Result.getOrThrow(keys.cacheKeyResult(address)),
    cacheKeyEffect: keys.cacheKeyEffect,
    [routeResources]: resources,
  })
  Object.freeze(route)
  return route
}
