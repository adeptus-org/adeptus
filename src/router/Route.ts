import { Duration, Effect, Result, Schema, SchemaIssue } from "effect"
import { InvalidRouteParams } from "./errors"

type Values = Readonly<Record<string, unknown>>

export interface LoadContext<Params extends Values = Values> {
  readonly params: Params
  readonly url: URL
  /** Aborted when the router stops. A load is shared by every navigation that
   * asks for the same route and params, so a navigation that is replaced does
   * not abort it: the result still goes to the cache. */
  readonly signal: AbortSignal
  /** The body of a submitted form (POST). A GET form puts its fields in `url`. */
  readonly formData?: FormData | null
}

export type ErrorPlacement = "source" | "destination"

interface RouteMeta<Id extends string, E> {
  readonly id: Id
  /** Where a failed load is shown: on the link that started it, which keeps
   * the user where they are, or on the page it leads to. Only a navigation
   * whose URL has not moved yet can stay at the source; a reload or Back and
   * Forward always show the error at the destination. */
  readonly onLoadError?: ErrorPlacement | ((error: E) => ErrorPlacement)
  /** How long a loaded result is fresh. A stale one is shown at once and
   * loaded again behind it. Defaults to 30 seconds. */
  readonly staleTime?: Duration.Input
  readonly enter?: string
  readonly exit?: string
}

interface RouteOptions<Id extends string, Params extends Values, Data, E, R> extends RouteMeta<Id, E> {
  readonly load: (context: LoadContext<Params>) => Effect.Effect<Data, E, R>
}

type SegmentField = Schema.ConstraintCodec<unknown, string> & {
  readonly "~encoded.optionality": "required"
  readonly "~type.optionality": "required"
}

export interface ParamsSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string>>> {
  readonly fields: Readonly<Record<string, SegmentField>>
}

type ParamName<Part extends string> = Part extends `:${infer Key}` ? Key : never
type PathKeys<Path extends string> = Path extends `${infer First}/${infer Rest}`
  ? ParamName<First> | PathKeys<Rest>
  : ParamName<Path>
type CheckKeys<Path extends string, S extends ParamsSchema> = [
  Exclude<PathKeys<Path>, keyof S["fields"]> | Exclude<keyof S["fields"], PathKeys<Path>>,
] extends [never] ? unknown : never
type WithParams<Path extends string, S extends ParamsSchema, Id extends string, Data, E, R> =
  RouteOptions<Id, S["Type"], Data, E, R> & {
    readonly params: S & CheckKeys<NoInfer<Path>, NoInfer<S>>
  }
type WithoutParams<Path extends string, Id extends string, Data, E, R> = RouteOptions<Id, {}, Data, E, R> & {
  readonly params?: never
} & ([PathKeys<NoInfer<Path>>] extends [never] ? unknown : never)

export const runLoader = Symbol("runRouteLoader")

type Href<Params extends Values> = [keyof Params] extends [never] ? () => string
  : <Input extends Params>(params: Input & Record<Exclude<keyof Input, keyof Params>, never>) => string

type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {}

/** What every route has, whatever its params, data and errors. */
export interface AnyRoute {
  readonly id: string
  readonly path: string
  readonly params: ParamsSchema | undefined
  readonly staleMillis: number
  readonly enter?: string | undefined
  readonly exit?: string | undefined
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown, any>
}

export interface DefinedRoute<Path extends string, S extends ParamsSchema | undefined, Id extends string, Data, E, R>
  extends AnyRoute
{
  readonly id: Id
  readonly path: Path
  readonly params: S
  readonly load: (context: LoadContext<Decoded<S>>) => Effect.Effect<Data, E, R>
  readonly onLoadError?: ErrorPlacement | ((error: E) => ErrorPlacement)
  readonly href: Href<Decoded<S>>
  /** Types only. */
  readonly "~types": { readonly params: Decoded<S>; readonly data: Data; readonly error: E; readonly services: R }
}

export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P } } ? P : never
export type DataOf<Rt> = Rt extends { readonly "~types": { readonly data: infer D } } ? D : never
export type ErrorOf<Rt> = Rt extends { readonly "~types": { readonly error: infer E } } ? E : never
export type ServicesOf<Rt> = Rt extends { readonly "~types": { readonly services: infer R } } ? R : never

const DEFAULT_STALE = Duration.seconds(30)

function define<const Path extends string, const S extends ParamsSchema, const Id extends string, Data, E = never, R = never>(
  path: Path,
  options: WithParams<Path, S, Id, Data, E, R>,
): DefinedRoute<Path, S, Id, Data, E, R>
function define<const Path extends string, const Id extends string, Data, E = never, R = never>(
  path: Path,
  options: WithoutParams<Path, Id, Data, E, R>,
): DefinedRoute<Path, undefined, Id, Data, E, R>
function define<const Path extends string, const S extends ParamsSchema, const Id extends string, Data, E = never, R = never>(
  spec: { readonly path: Path } & WithParams<Path, S, Id, Data, E, R>,
): DefinedRoute<Path, S, Id, Data, E, R>
function define<const Path extends string, const Id extends string, Data, E = never, R = never>(
  spec: { readonly path: Path } & WithoutParams<Path, Id, Data, E, R>,
): DefinedRoute<Path, undefined, Id, Data, E, R>
function define(
  input: string | (RouteOptions<string, never, unknown, unknown, unknown> & { path: string; params?: ParamsSchema }),
  options?: RouteOptions<string, never, unknown, unknown, unknown> & { params?: ParamsSchema },
): unknown {
  const spec = typeof input === "string" ? { ...options!, path: input } : input
  const placement = spec.onLoadError ?? "source"
  return {
    ...spec,
    params: spec.params,
    staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
    placementOf: (error: unknown) => typeof placement === "function" ? placement(error) : placement,
    // match() validated the input with this route's decoder. Only the router
    // crosses the boundary between routes with heterogeneous params.
    [runLoader]: (context: LoadContext) => spec.load(context as LoadContext<never>),
    href(params: Values = {}): string {
      if (!spec.params) return spec.path
      const encoded = Schema.encodeSync(spec.params)(params)
      return spec.path.split("/").map((part) => {
        if (!part.startsWith(":")) return part
        const key = part.slice(1)
        const value = encoded[key]
        if (!value || value === "." || value === "..") throw new InvalidRouteParams({ path: spec.path, fields: [key] })
        return encodeURIComponent(value)
      }).join("/")
    },
  }
}

export const Route = { define }

// Matching ------------------------------------------------------------------

export type Match =
  | { readonly route: AnyRoute; readonly params: Values; readonly invalid: null }
  | { readonly route: AnyRoute; readonly params: {}; readonly invalid: InvalidRouteParams }

/** A static segment outranks a param, so `/projects/new` wins over
 * `/projects/:id` whatever order the routes were given in. */
export function rank(routes: ReadonlyArray<AnyRoute>): ReadonlyArray<AnyRoute> {
  const score = (route: AnyRoute) => route.path.split("/").map((part) => part.startsWith(":") ? "1" : "2").join("")
  return [...routes].sort((a, b) => score(b).localeCompare(score(a)))
}

/** Empty segments are kept: `/projects//x` is not `/projects/x`. */
function segments(path: string): Array<string> {
  return path.split("/")
}

export function selectRoute(routes: ReadonlyArray<AnyRoute>, pathname: string) {
  const actual = segments(pathname)
  for (const route of routes) {
    const parts = segments(route.path)
    if (parts.length === actual.length && parts.every((part, i) => part.startsWith(":") || part === actual[i])) {
      return { route, actual, parts }
    }
  }
  return null
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

export function match(routes: ReadonlyArray<AnyRoute>, url: URL): Match | null {
  const selected = selectRoute(routes, url.pathname)
  if (!selected) return null
  const { actual, parts, route } = selected
  const raw: Record<string, string> = Object.create(null)
  const malformed: Array<string> = []
  for (const [i, part] of parts.entries()) {
    if (!part.startsWith(":")) continue
    const key = part.slice(1)
    try {
      raw[key] = decodeURIComponent(actual[i]!)
      if (!raw[key]) malformed.push(key)
    } catch {
      malformed.push(key)
    }
  }
  if (malformed.length) return { route, params: {}, invalid: new InvalidRouteParams({ path: route.path, fields: malformed }) }
  if (!route.params) return { route, params: raw, invalid: null }
  const decoded = Schema.decodeUnknownResult(route.params, { errors: "all" })(raw)
  if (Result.isSuccess(decoded)) return { route, params: decoded.success, invalid: null }
  const fields = formatIssues(decoded.failure.issue).issues.map((issue) => issue.path?.[0])
  const keys = [...new Set(fields.filter((field): field is string => typeof field === "string"))]
  return {
    route,
    params: {},
    invalid: new InvalidRouteParams({ path: route.path, fields: keys.length ? keys : Object.keys(route.params.fields) }),
  }
}
