import { Duration, Effect, Schema, SchemaIssue } from "effect"
import type { CacheKey } from "./DataCache"
import { InvalidRouteParams } from "./errors"
import type { LoadError } from "./errors"
import { motionOf } from "./Motion"
import type { Motion, MotionInput } from "./Motion"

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
  /** For `fetch(url, { cache })`: `no-cache` when the router loads it again behind
   * what it shows, so the browser's HTTP cache asks the server (a conditional
   * request with the ETag, a 304 when nothing changed) instead of answering with
   * the copy that is stale. `default` otherwise. */
  readonly cache?: RequestCache
  /** Hands the router the response, for a route with `freshness: "http"`: its
   * `Cache-Control` and `Age` decide how long the data is fresh. */
  readonly respond?: (response: Response | Headers) => void
}

/** Where a failed load is shown: on the link that started it (`origin`), which
 * keeps the user where they are, or on the page it leads to (`destination`). */
export const ErrorPlacement = Schema.Literals(["origin", "destination"])
export type ErrorPlacement = typeof ErrorPlacement.Type

/** When the URL moves. `when-ready` waits for the loader (the deferred commit);
 * `immediate` moves it at once and shows the route's loading screen meanwhile.
 * Back, Forward and reload cannot be held, and always wait for the data before
 * they draw, so the scroll position is put back on the page as it will be. */
export const CommitWhen = Schema.Literals(["when-ready", "immediate"])
export type CommitWhen = typeof CommitWhen.Type

// Resources -------------------------------------------------------------------

/** Data a screen can be drawn without: each starts once the screen is committed,
 * and arrives by itself. The keys are the app's. */
export type Resources = Readonly<Record<string, Effect.Effect<any, any, any>>>

export type ResourceState<A, E> =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Ready"; readonly value: A }
  | { readonly _tag: "Failed"; readonly error: LoadError<E> }

export type ResourceStates<Res> = {
  readonly [K in keyof Res]: Res[K] extends Effect.Effect<infer A, infer E, any> ? ResourceState<A, E> : never
}

type ResourceServices<Res> = Res[keyof Res] extends infer T ? T extends Effect.Effect<any, any, infer R> ? R : never
  : never

// Visit -----------------------------------------------------------------------

/** The state of one visit, kept in the history entry (the Navigation API's
 * `updateCurrentEntry({ state })`), so Back and Forward find it as it was left.
 * It is encoded with the schema as it is written and decoded as it is read: a
 * value that no longer fits the schema is dropped, never handed to the view. */
export type VisitSchema = Schema.Codec<any, any>
export type VisitOf<VS> = VS extends VisitSchema ? VS["Type"] : never

// Persist ---------------------------------------------------------------------

type SuccessOf<T> = T extends Effect.Effect<infer A, any, any> ? A : never

/** Keeps the loader's data, and any resources named, in the history entry too,
 * encoded with these schemas. A reload of the page, or a traversal into a fresh
 * document, then draws what the entry holds at once and loads it again behind it
 * (stale-while-revalidate); the new data replaces it as it arrives. A value that
 * cannot be encoded, does not fit the browser's limit, or no longer decodes is
 * dropped, and the page loads as it would without it. The entry is this visit's:
 * another tab, or a link to the same address, starts from the network. */
export interface Persist<Data, Res> {
  readonly data: Schema.Codec<Data, any>
  readonly resources?: { readonly [K in keyof Res]?: Schema.Codec<SuccessOf<Res[K]>, any> }
}

// Views -----------------------------------------------------------------------

/** A form's fields, by name, as an action receives them before its own schema. */
export const FormFields = Schema.Record(Schema.String, Schema.String)
export type FormFields = typeof FormFields.Type

export const ActionStatus = Schema.Struct({
  status: Schema.Literals(["idle", "pending", "error"]),
  /** The fields sent, while it is pending. */
  input: Schema.NullOr(FormFields),
  message: Schema.NullOr(Schema.String),
})
export type ActionStatus = typeof ActionStatus.Type

export const LinkStatus = Schema.Struct({
  status: Schema.Literals(["idle", "loading", "error"]),
  message: Schema.NullOr(Schema.String),
})
export type LinkStatus = typeof LinkStatus.Type

/** What every view is given besides its own data. */
export interface ViewTools {
  readonly url: URL
  /** Calls `listener` now and whenever the state of a link changes, for as long
   * as the view is on screen. `key` tells apart two links to one address. */
  readonly linkState: (href: string, key: string | undefined, listener: (state: LinkStatus) => void) => void
  readonly navigate: (href: string, options?: { readonly key?: string }) => void
  /** Calls `listener` now and whenever the state of one of this page's actions
   * changes: pending while it runs (with what was sent), its error if it failed. */
  readonly actionState: (intent: string, listener: (state: ActionStatus) => void) => void
  /** Calls `listener` now and whenever another page is drawn under this view: how a
   * layout knows which of its children is on screen, to mark its tab, say. */
  readonly onPage: (listener: (page: { readonly routeId: string | null; readonly href: string }) => void) => void
  /** The data cache, for a change the app makes: every screen showing the key is
   * drawn with it, and Back finds it. */
  readonly cache: {
    /** Typed by the key: a view's own is `dataKey`, another route's `route.cacheKey`. */
    readonly update: <A>(key: CacheKey<A>, change: (data: A) => NoInfer<A>) => void
    readonly invalidate: (key: string) => void
  }
}

/** Invariant in each of its types: a route's views are methods, whose parameter is
 * compared both ways, and only invariance keeps a view from asking for more than
 * its route gives it. */
export interface ViewProps<in out Params, in out Data, Res, in out Visit> extends ViewTools {
  /** The data cache's key for `data` (the route's `key`), typed by it. */
  readonly dataKey: CacheKey<Data>
  readonly params: Params
  readonly data: Data
  readonly resources: Res
  readonly visit: Visit | null
  readonly setVisit: (visit: Visit) => void
  /** Called when the same visit changes: a resource arrived, the data was
   * loaded again behind a stale copy, or the visit was written. */
  readonly onUpdate: (listener: (next: { readonly data: Data; readonly resources: Res; readonly visit: Visit | null }) => void) => void
}

export interface ErrorViewProps<in out E> extends ViewTools {
  readonly error: LoadError<E> | InvalidRouteParams
  /** Loads the page again; null when trying again cannot help (a bad URL). */
  readonly retry: (() => void) | null
}

export type View<Props> = (props: Props) => Node

// Actions -----------------------------------------------------------------------

/**
 * A change the route's page sends, from a native `<form method="post">` whose
 * submitter (or a field) is named `intent` with the action's name as its value.
 * The router hears it in the `navigate` event and runs the action instead of
 * navigating: the URL and the history stay as they are.
 *
 * - `input` decodes the form's fields (all but `intent`) with a schema.
 * - `optimistic` is what the route's data looks like once the change is made: shown
 *   at once, on every screen showing that key, and taken back alone if the change
 *   fails, without undoing another change made meanwhile.
 * - `run` makes the change: its error is typed, and reaches the view.
 * - `invalidates` names what else the change made old: keys (`project:42`) or tags
 *   that routes give their data (`projects`). What is on screen is loaded again at
 *   once; the rest is loaded again before it is drawn next.
 */
export interface ActionSpec<Params, Data, I, A, E, R> {
  readonly input?: Schema.Codec<I, any> | undefined
  readonly optimistic?: ((context: { readonly input: I; readonly data: Data }) => Data) | undefined
  readonly run: (context: { readonly input: I; readonly params: Params; readonly formData: FormData }) => Effect.Effect<A, E, R>
  readonly invalidates?:
    | ((context: { readonly input: I; readonly params: Params; readonly result: A }) => ReadonlyArray<string>)
    | undefined
}

export type AnyAction = ActionSpec<any, any, any, any, any, any>
export type Actions = Readonly<Record<string, AnyAction>>

/** What an action's `run` receives: what its schema decodes the form's fields to,
 * or, with no schema, the fields as they came, strings by name. Worked out from the
 * schema alone, so `run` cannot claim the fields are anything else. */
export type ActionInput<S> = S extends Schema.Codec<infer I, any> ? I : FormFields

export interface ActionBuilder<Params, Data> {
  readonly action: <S extends Schema.Codec<any, any> | undefined = undefined, A = unknown, E = never, R = never>(
    spec: ActionSpec<Params, Data, ActionInput<S>, A, E, R> & { readonly input?: S },
  ) => ActionSpec<Params, Data, ActionInput<S>, A, E, R>
}

type ActionServices<Acts> = Acts[keyof Acts] extends infer T ? T extends ActionSpec<any, any, any, any, any, infer R> ? R : never
  : never
export type ActionErrorOf<Rt> = Rt extends { readonly "~types": { readonly actions: infer Acts } }
  ? Acts[keyof Acts] extends infer T ? T extends ActionSpec<any, any, any, any, infer E, any> ? E : never : never
  : never

// Options -----------------------------------------------------------------------

interface RouteOptions<
  Id extends string,
  Params extends Values,
  Data,
  E,
  R,
  Res extends Resources,
  VS,
  Acts extends Actions = {},
  Ch extends ReadonlyArray<AnyRoute> = [],
> {
  readonly id: Id
  readonly load: (context: LoadContext<Params>) => Effect.Effect<Data, E, R>
  /** What the data is, as a key of the data cache: the thing it is, not the
   * address it was loaded at (`project:42`). Routes that give one key share one
   * value, so a change seen on one is what Back finds on the other. Defaults to
   * the route's id with the path and the query. Each resource is kept under this
   * key and its own name. */
  readonly key?: (context: { readonly params: Params; readonly url: URL }) => string
  /** What changes this route's page can send, by name. */
  readonly actions?: (builder: ActionBuilder<Params, Data>) => Acts
  /** Names this data answers to, besides its key, for an action's `invalidates`
   * (a list of projects: `projects`). */
  readonly tags?: (context: { readonly params: Params; readonly data: Data }) => ReadonlyArray<string>
  readonly resources?: (context: { readonly data: Data; readonly params: Params }) => Res
  readonly visit?: VS
  readonly persist?: NoInfer<Persist<Data, Res>>
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: E) => ErrorPlacement)
  /** How long a loaded result (and each resource) is fresh. A stale one is shown at
   * once and loaded again behind it. Defaults to 30 seconds. */
  readonly staleTime?: Duration.Input
  /** `staleTime` (the default) or `http`: how long the data is fresh, and how long it
   * may then be drawn while it loads again, are what the response's `Cache-Control`
   * says (handed to `respond`). A response that says nothing falls back to `staleTime`. */
  readonly freshness?: "staleTime" | "http"
  // Methods, not function properties: a view written elsewhere and passed by name
  // then takes part in inference as a loader does, and the resources are still
  // inferred from `resources`. A method's parameter is compared both ways, so
  // `ViewProps` is invariant in what it carries (`in out`): a view that asks for
  // more than the loader gives (a field it does not return) is refused.
  view?(props: ViewProps<Params, Data, ResourceStates<Res>, VisitOf<VS>>): Node
  errorView?(props: ErrorViewProps<E>): Node
  /** Drawn while an `immediate` commit waits for its data. */
  loadingView?(props: ViewTools & { readonly params: Params }): Node
  /** Routes drawn inside this one, which is then their layout: its `view` holds an
   * element marked `data-router-outlet`, where the matching child is drawn. A
   * layout is not a page by itself; a child at its own path is its index. Children
   * give their whole path, the layout's included, and declare its params too, so
   * the layout's params reach them typed. Moving between two children of one
   * layout leaves the layout in place, with what it holds. */
  readonly children?: Ch
  readonly enter?: MotionInput
  readonly exit?: MotionInput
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
type WithParams<
  Path extends string,
  S extends ParamsSchema,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  VS,
  Acts extends Actions,
  Ch extends ReadonlyArray<AnyRoute>,
> =
  & RouteOptions<Id, S["Type"], Data, E, R, Res, VS, Acts, Ch>
  & {
    readonly params: S & CheckKeys<NoInfer<Path>, NoInfer<S>>
  }
type WithoutParams<
  Path extends string,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  VS,
  Acts extends Actions,
  Ch extends ReadonlyArray<AnyRoute>,
> =
  & RouteOptions<Id, {}, Data, E, R, Res, VS, Acts, Ch>
  & { readonly params?: never }
  & ([PathKeys<NoInfer<Path>>] extends [never] ? unknown : never)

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
  readonly freshness: "staleTime" | "http"
  readonly commitWhen: CommitWhen
  readonly enterMotion: Motion | undefined
  readonly exitMotion: Motion | undefined
  readonly visitSchema: VisitSchema | undefined
  readonly persistSpec: Persist<unknown, Resources> | undefined
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly keyOf: (params: unknown, url: URL) => string
  readonly tagsOf: (params: unknown, data: unknown) => ReadonlyArray<string>
  readonly actionsOf: Actions
  readonly resourcesOf: (context: { readonly data: unknown; readonly params: unknown }) => Resources
  readonly children: ReadonlyArray<AnyRoute>
  readonly views: {
    readonly view: View<any> | undefined
    readonly errorView: View<any> | undefined
    readonly loadingView: View<any> | undefined
  }
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown, any>
}

export interface DefinedRoute<
  Path extends string,
  S extends ParamsSchema | undefined,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources = {},
  VS = undefined,
  Acts extends Actions = {},
  Ch extends ReadonlyArray<AnyRoute> = [],
> extends AnyRoute {
  readonly id: Id
  readonly path: Path
  readonly params: S
  readonly load: (context: LoadContext<Decoded<S>>) => Effect.Effect<Data, E, R>
  readonly href: Href<Decoded<S>>
  /** The data cache's key for this route's data at an address, typed by the data:
   * what `cache.set` and `cache.update` take. */
  readonly cacheKey: (context: { readonly params: Decoded<S>; readonly url: URL }) => CacheKey<Data>
  /** Types only. */
  readonly "~types": {
    readonly params: Decoded<S>
    readonly data: Data
    readonly error: E
    readonly services: R | ResourceServices<Res> | ActionServices<Acts>
    readonly actions: Acts
    readonly children: Ch[number]
    readonly resources: ResourceStates<Res>
    readonly visit: VisitOf<VS>
  }
}

export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P } } ? P : never
export type DataOf<Rt> = Rt extends { readonly "~types": { readonly data: infer D } } ? D : never
export type ErrorOf<Rt> = Rt extends { readonly "~types": { readonly error: infer E } } ? E : never
export type ServicesOf<Rt> = Rt extends { readonly "~types": { readonly services: infer R } } ? R : never
export type ResourcesOf<Rt> = Rt extends { readonly "~types": { readonly resources: infer X } } ? X : never
/** A route and every route under it, its layouts' children included. */
export type TreeOf<Rt> = Rt | (Rt extends { readonly "~types": { readonly children: infer C } } ? [C] extends [never] ? never
  : TreeOf<C>
  : never)

/** Every route of the tree under the ones given, as routes. */
export type RoutesOf<Rt> = Extract<TreeOf<Rt>, AnyRoute>

export type VisitTypeOf<Rt> = Rt extends { readonly "~types": { readonly visit: infer V } } ? V : never

const DEFAULT_STALE = Duration.seconds(30)

type AnyOptions = RouteOptions<string, never, unknown, unknown, unknown, Resources, unknown, Actions, ReadonlyArray<AnyRoute>> & {
  params?: ParamsSchema
}

function define<
  const Path extends string,
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  VS extends VisitSchema | undefined = undefined,
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
>(path: Path, options: WithParams<Path, S, Id, Data, E, R, Res, VS, Acts, Ch>): DefinedRoute<Path, S, Id, Data, E, R, Res, VS, Acts, Ch>
function define<
  const Path extends string,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  VS extends VisitSchema | undefined = undefined,
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
>(path: Path, options: WithoutParams<Path, Id, Data, E, R, Res, VS, Acts, Ch>): DefinedRoute<Path, undefined, Id, Data, E, R, Res, VS, Acts, Ch>
function define<
  const Path extends string,
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  VS extends VisitSchema | undefined = undefined,
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
>(
  spec: { readonly path: Path } & WithParams<Path, S, Id, Data, E, R, Res, VS, Acts, Ch>,
): DefinedRoute<Path, S, Id, Data, E, R, Res, VS, Acts, Ch>
function define<
  const Path extends string,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  VS extends VisitSchema | undefined = undefined,
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
>(
  spec: { readonly path: Path } & WithoutParams<Path, Id, Data, E, R, Res, VS, Acts, Ch>,
): DefinedRoute<Path, undefined, Id, Data, E, R, Res, VS, Acts, Ch>
function define(input: string | object, options?: object): unknown {
  const spec = (typeof input === "string" ? { ...options, path: input } : input) as AnyOptions & { path: string }
  const placement = spec.onLoadError ?? "origin"
  // Without a key: the address the route itself matched. A layout matches only its
  // prefix, so its pages, and their queries, never change what it is.
  const keyOf = (params: unknown, url: URL) => {
    if (spec.key) return spec.key({ params: params as never, url })
    if (!spec.children?.length) return `${spec.id}:${url.pathname}${url.search}`
    const own = spec.path === "/" ? 1 : spec.path.split("/").length
    return `${spec.id}:${url.pathname.split("/").slice(0, own).join("/") || "/"}`
  }
  const enterMotion = motionOf(spec.enter)
  const exitMotion = motionOf(spec.exit)
  return {
    ...spec,
    params: spec.params,
    staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
    freshness: spec.freshness ?? "staleTime",
    commitWhen: spec.commit ?? "when-ready",
    enterMotion,
    exitMotion,
    visitSchema: spec.visit as VisitSchema | undefined,
    persistSpec: spec.persist as Persist<unknown, Resources> | undefined,
    placementOf: (error: unknown) => typeof placement === "function" ? placement(error) : placement,
    tagsOf: (params: unknown, data: unknown) => spec.tags ? spec.tags({ params: params as never, data }) : [],
    actionsOf: spec.actions ? spec.actions({ action: (action) => action }) : {},
    keyOf,
    cacheKey: ({ params, url }: { params: unknown; url: URL }) => keyOf(params, url),
    resourcesOf: (context: { data: unknown; params: unknown }) =>
      spec.resources ? spec.resources(context as { data: unknown; params: never }) : {},
    views: { view: spec.view, errorView: spec.errorView, loadingView: spec.loadingView },
    children: spec.children ?? [],
    // match() validated the input with this route's decoder. Only the router
    // crosses the boundary between routes with heterogeneous params.
    [runLoader]: (context: LoadContext) => spec.load(context as LoadContext<never>),
    // Synchronous, since a view calls it as it draws: a params schema's encoding has to
    // be (its decoding may wait, and the router waits for it).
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

const fits = (parts: ReadonlyArray<string>, actual: ReadonlyArray<string>, prefix: boolean) =>
  (prefix ? parts.length <= actual.length : parts.length === actual.length) &&
  parts.every((part, i) => part.startsWith(":") || part === actual[i])

interface Selected {
  readonly route: AnyRoute
  readonly parts: ReadonlyArray<string>
}

/** The routes an address goes through: the layouts, outermost first, and the page. */
function chainOf(routes: ReadonlyArray<AnyRoute>, actual: ReadonlyArray<string>):
  | { readonly layouts: ReadonlyArray<Selected>; readonly page: Selected }
  | null
{
  for (const route of rank(routes)) {
    const parts = segments(route.path)
    if (route.children.length) {
      // A layout at the root is the empty prefix: "/" holds "/c".
      const prefix = route.path === "/" ? [""] : parts
      if (!fits(prefix, actual, true)) continue
      const inner = chainOf(route.children, actual)
      if (inner) return { layouts: [{ route, parts: prefix }, ...inner.layouts], page: inner.page }
      continue
    }
    if (fits(parts, actual, false)) return { layouts: [], page: { route, parts } }
  }
  return null
}

/** Whether a route answers for this path, through its layouts if it has any. */
export function selectRoute(routes: ReadonlyArray<AnyRoute>, pathname: string) {
  return chainOf(routes, segments(pathname))
}

/** Every route of the tree, layouts and children included. */
export function flatten(routes: ReadonlyArray<AnyRoute>): ReadonlyArray<AnyRoute> {
  return routes.flatMap((route) => [route, ...flatten(route.children)])
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** The address's raw segments for a route's params: undecodable or empty ones are
 * named, since no schema can say anything of them. */
function rawParams({ parts }: Selected, actual: ReadonlyArray<string>) {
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
  return { raw, malformed }
}

/** Decodes a route's params with its schema, which may be asynchronous: the router
 * waits for it before the loader runs. A params schema needs no services. */
const decodeAt = Effect.fnUntraced(function*(selected: Selected, actual: ReadonlyArray<string>) {
  const { route } = selected
  const { raw, malformed } = rawParams(selected, actual)
  if (malformed.length) {
    return { route, params: {}, invalid: new InvalidRouteParams({ path: route.path, fields: malformed }) } satisfies Match
  }
  const schema = route.params
  if (!schema) return { route, params: raw, invalid: null } satisfies Match
  return yield* Schema.decodeUnknownEffect(schema, { errors: "all" })(raw).pipe(
    Effect.map((params): Match => ({ route, params, invalid: null })),
    Effect.catch((error) => {
      const fields = formatIssues(error.issue).issues.map((issue) => issue.path?.[0])
      const keys = [...new Set(fields.filter((field): field is string => typeof field === "string"))]
      return Effect.succeed<Match>({
        route,
        params: {},
        invalid: new InvalidRouteParams({ path: route.path, fields: keys.length ? keys : Object.keys(schema.fields) }),
      })
    }),
  )
})

export type Chain = { readonly layouts: ReadonlyArray<Match & { invalid: null }>; readonly page: Match }

/** The page an address leads to, with its params decoded. */
export const match = (routes: ReadonlyArray<AnyRoute>, url: URL): Effect.Effect<Match | null> =>
  Effect.map(matchChain(routes, url), (chain) => chain?.page ?? null)

/** The page and the layouts around it, each with its own params decoded. A layout
 * whose params do not decode is left out: its page says why. */
export const matchChain = Effect.fnUntraced(function*(routes: ReadonlyArray<AnyRoute>, url: URL) {
  const actual = segments(url.pathname)
  const chain = chainOf(routes, actual)
  if (!chain) return null
  // A layout whose params do not decode stops the chain there: it is the page that
  // says why, under the layouts above it, and nothing below it loads.
  const layouts: Array<Match & { invalid: null }> = []
  for (const layout of chain.layouts) {
    const decoded = yield* decodeAt(layout, actual)
    if (decoded.invalid) return { layouts, page: decoded } satisfies Chain
    layouts.push(decoded as Match & { invalid: null })
  }
  return { layouts, page: yield* decodeAt(chain.page, actual) } satisfies Chain
}) as (routes: ReadonlyArray<AnyRoute>, url: URL) => Effect.Effect<Chain | null>
