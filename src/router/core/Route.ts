import { Cause, Duration, Effect, Exit, Option, Predicate, Result, Schema, Scope } from "effect"
import { Context as ContextModule } from "effect"
import type { Context } from "effect"
import { unsafeCoerce } from "./coerce"
import { appServices } from "./services"
import { synchronousExit } from "./synchronous"
import type { CacheKey, Store } from "./Store"
import { AsyncQueryKey, InvalidQueryArgs, InvalidRouteParams, InvalidSearch, LoadError, HrefEncoderError, QueryKeyDefect, validationIssues } from "./errors"
import * as Query from "./Query"
import { isRouteQuery, query } from "./RouteQuery"
import type { AnyRouteQuery, RouteQuery } from "./RouteQuery"

/** Values by name: what params and a query decode to before a route types them. */
export const Values = Schema.Record(Schema.String, Schema.Unknown)
export type Values = typeof Values.Type

export interface LoadContext<Params extends Values = Values, Search extends Values = Values> {
  readonly params: Params
  /** The query, decoded with the route's `search` schema: `{}` without one. */
  readonly search: Search
  readonly url: URL
  /** The load's own: aborted when the load ends, and when it is interrupted (the
   * router stops, the session changes). A load is shared by every navigation that
   * asks for the same route and params, so a navigation that is replaced does
   * not abort it: the result still goes to the cache. The load also runs in a Scope
   * of its own, closed when it ends: what it acquires is released then. */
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
 * and arrives by itself. The keys are the app's. Each is an Effect (kept under the
 * screen's data and its name), or a query's entry (`Route.query(NotesOf, { … })`),
 * kept as that entry: shared by every screen and route that reads it, made old by
 * the query's `invalidate`, kept with its schema. */
export type Resource = Effect.Effect<unknown, unknown, unknown> | { readonly _tag: "RouteQuery"; readonly args: unknown }
export type Resources = Readonly<Record<string, Resource>>

/** A resource's state, as a schema, over the schema of its value: its error decodes
 * as a `LoadError`, whose expected error is `unknown`. */
export const ResourceState = <A extends Schema.Top>(value: A) =>
  Schema.Union([
    Schema.TaggedStruct("Loading", {}),
    Schema.TaggedStruct("Ready", { value }),
    Schema.TaggedStruct("Failed", { error: LoadError }),
  ])
/** The schema's type, typed by the resource: its value `A`, its loader's error `E`
 * (which no schema of the router's can know). */
export type ResourceState<A, E> =
  | typeof ResourceLoading.Type
  | { readonly _tag: "Ready"; readonly value: A }
  | { readonly _tag: "Failed"; readonly error: LoadError<E> }
const ResourceLoading = Schema.TaggedStruct("Loading", {})

export type ResourceStates<Res> = {
  readonly [K in keyof Res]: Res[K] extends Effect.Effect<infer A, infer E, any> ? ResourceState<A, E>
    : Res[K] extends RouteQuery<infer A, infer E, any> ? ResourceState<A, E>
    : never
}

type ResourceServices<Res> = Res[keyof Res] extends infer T ? T extends Effect.Effect<any, any, infer R> ? R
  : T extends RouteQuery<infer _A, infer _E, infer R> ? R
  : never
  : never

// Persist ---------------------------------------------------------------------

type SuccessOf<T> = T extends Effect.Effect<infer A, any, any> ? A : T extends RouteQuery<infer A, infer _E, infer _R> ? A : never

/** Keeps the loader's data, and any resources named, in the history entry too,
 * encoded with their schemas: the data's is its load's (`Route.output(schema, …)`) or
 * its query's `success`; a load with no schema keeps only its resources. A reload of the page, or a traversal into a fresh
 * document, then draws what the entry holds at once and loads it again behind it
 * (stale-while-revalidate); the new data replaces it as it arrives. A value that
 * cannot be encoded, does not fit the browser's limit, or no longer decodes is
 * dropped, and the page loads as it would without it. The entry is this one's:
 * another tab, or a link to the same address, starts from the network. */
export interface Persist<_Data, Res> {
  readonly resources?: { readonly [K in keyof Res]?: Schema.Codec<SuccessOf<Res[K]>, unknown> }
}

// A load's output ---------------------------------------------------------------

/** What a route's load returns when it says the schema of its data:
 * `Route.output(schema, effect)`. */
export interface RouteOutput<A, E, R> {
  readonly _tag: "RouteOutput"
  readonly schema: Schema.Codec<A, unknown>
  readonly effect: Effect.Effect<A, E, R>
}
type AnyRouteOutput = RouteOutput<unknown, unknown, unknown>

/**
 * A load's data with its schema:
 * `load: ({ params }) => Route.output(ProjectDetail, Effect.gen(...))`. What the
 * Effect gives must be the schema's type. The schema says what the route's data is
 * outside this process: a server renders the route and ships only that output,
 * encoded with it (never what the load read on the way), and the client decodes it
 * with its own copy and draws it without running the load. It is also what the
 * history entry keeps (`persist`). A load that says no schema is drawn by the client
 * only. Building it runs nothing.
 */
const output = <A, E, R>(schema: Schema.Codec<A, unknown>, effect: Effect.Effect<NoInfer<A>, E, R>): RouteOutput<A, E, R> =>
  ({ _tag: "RouteOutput", schema, effect })

const isRouteOutput = (value: unknown): value is AnyRouteOutput =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "_tag") && value._tag === "RouteOutput"

// Forms and links -------------------------------------------------------------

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
export interface ActionSpec<Params, Data, I, A, E, R, Search = {}> {
  /** Decodes the form's fields, which are text: its encoded side is strings by name. */
  readonly input?: Schema.Codec<I, ActionFields> | undefined
  readonly optimistic?: ((context: { readonly input: I; readonly data: Data }) => Data) | undefined
  readonly run: (
    context: { readonly input: I; readonly params: Params; readonly search: Search; readonly formData: FormData },
  ) => Effect.Effect<A, E, R>
  readonly invalidates?:
    | ((context: { readonly input: I; readonly params: Params; readonly search: Search; readonly result: A }) => ReadonlyArray<string>)
    | undefined
}

/** What every action is. Its functions take `never`, which every action's context
 * fits: nothing can call one as it is held here. The router reads it with `runnable`. */
export interface AnyAction {
  readonly input?: Schema.Codec<unknown, ActionFields> | undefined
  readonly optimistic?: ((context: never) => unknown) | undefined
  readonly run: (context: never) => Effect.Effect<unknown, unknown, unknown>
  readonly invalidates?: ((context: never) => ReadonlyArray<string>) | undefined
}
export type Actions = Readonly<Record<string, AnyAction>>

/** An action as the router runs it: for any route, so with what any route's action is
 * handed (decoded fields, params and query by name) and the services `R` of the tree. */
export interface RunnableAction<R> {
  readonly input: Schema.Codec<unknown, ActionFields> | undefined
  readonly optimistic: ((context: { readonly input: unknown; readonly data: unknown }) => unknown) | undefined
  readonly run: (
    context: { readonly input: unknown; readonly params: Values; readonly search: Values; readonly formData: FormData },
  ) => Effect.Effect<unknown, unknown, R>
  readonly invalidates:
    | ((context: { readonly input: unknown; readonly params: Values; readonly search: Values; readonly result: unknown }) => ReadonlyArray<string>)
    | undefined
}

/** The router's one reading of an action as any route's: the route that declared it
 * typed its context by its own schemas, which decode what the router hands it, and its
 * services are the tree's. */
export const runnable = <R>(action: AnyAction): RunnableAction<R> => unsafeCoerce<RunnableAction<R>>(action)

/** What an action's `run` receives: what its schema decodes the form's fields to,
 * or, with no schema, the fields as they came, strings by name. Worked out from the
 * schema alone, so `run` cannot claim the fields are anything else. */
export type ActionInput<S> = S extends Schema.Codec<infer I, any> ? I : FormFields

/** What an action's schema decodes from: a form's text fields, by name. */
export const ActionFields = Schema.Record(Schema.String, Schema.UndefinedOr(Schema.String))
export type ActionFields = typeof ActionFields.Type

export interface ActionBuilder<Params, Data, Search = {}> {
  readonly action: <S extends Schema.Codec<unknown, ActionFields> | undefined = undefined, A = unknown, E = never, R = never>(
    spec: ActionSpec<Params, Data, ActionInput<S>, A, E, R, Search> & { readonly input?: S },
  ) => ActionSpec<Params, Data, ActionInput<S>, A, E, R, Search>
}

type ActionServices<Acts> = Acts[keyof Acts] extends infer T ? T extends ActionSpec<any, any, any, any, any, infer R, any> ? R : never
  : never
export type ActionErrorOf<Rt> = Rt extends { readonly "~types": { readonly actions: infer Acts } }
  ? Acts[keyof Acts] extends infer T ? T extends ActionSpec<any, any, any, any, infer E, any, any> ? E : never : never
  : never

/** The actions a route declares, by name. */
export type ActionsOf<Rt> = Rt extends { readonly "~types": { readonly actions: infer Acts } } ? Acts : never
/** The names of a route's actions: what a form sends as `intent`. */
export type IntentOf<Rt> = keyof ActionsOf<Rt> & string
/** What one action of a route gives when it is made. */
export type ActionResultOf<Rt, K extends IntentOf<Rt>> = ActionsOf<Rt>[K] extends ActionSpec<any, any, any, infer A, any, any, any> ? A
  : never
/** What one action of a route fails with, as its `run` says. */
export type ActionFailureOf<Rt, K extends IntentOf<Rt>> = ActionsOf<Rt>[K] extends
  ActionSpec<any, any, any, any, infer E, any, any> ? E : never

// Guards ------------------------------------------------------------------------

/** A guard's way out to another address: `Route.redirect("/login")`. Not an error of
 * the route's: the router follows it, never shows it. */
export class Redirect extends Schema.TaggedError<Redirect>()("Redirect", { href: Schema.String }) {}

/** Leads elsewhere instead of opening the route: a click ends at `href` with no
 * entry of the guarded address in the history; Back or a reload replace it; a
 * server answers 302. */
export const redirect = (href: string): Effect.Effect<never, Redirect> => Effect.fail(new Redirect({ href }))

/** What a guard is handed: the address of the route it guards, decoded with its schemas. */
export interface GuardContext {
  /** Ends with this attempt's render, abandonment or interruption. For actions it
   * ends with the run; on the server it lasts through the response body. */
  readonly scope: Scope.Scope
  /** Owns services supplied by this guard. Borrowed by dependent loads and actions
   * and by the mounted branch. On the server this is the request scope. */
  readonly branchScope: Scope.Scope
  readonly url: URL
  readonly params: Values
  readonly search: Values
}

/**
 * Runs before a route's branch loads anything: it lets it open, giving services to
 * what comes after it (the next guards, the route's load, resources and actions, and
 * its children's), fails with a typed error (shown as a load's, at its origin or its
 * destination), or redirects (`Route.redirect`).
 */
export interface Guard<Out, E, In> {
  readonly _tag: "Guard"
  readonly run: (context: GuardContext) => Effect.Effect<Context.Context<Out>, E | Redirect, In>
}
export type AnyGuard = Guard<never, unknown, unknown>
export type Guards = ReadonlyArray<AnyGuard>

/** A guard from an Effect that gives the services it opens the branch with, or from a
 * function of the address it guards. */
export const guard = <Out, E, In>(
  run: Effect.Effect<Context.Context<Out>, E, In> | ((context: GuardContext) => Effect.Effect<Context.Context<Out>, E, In>),
): Guard<Out, Exclude<E, Redirect>, In> => ({
  _tag: "Guard",
  run: unsafeCoerce<Guard<Out, Exclude<E, Redirect>, In>["run"]>(Effect.isEffect(run) ? () => run : run),
})

/** How a branch's guards went: open, with the services they gave; led elsewhere; or
 * refused, at the route whose guard refused, with its error (a defect is `Cause`). A
 * union of Effects' outcomes, not data: it carries a context. */
export type GuardOutcome =
  | { readonly _tag: "Open"; readonly context: Context.Context<never> }
  | { readonly _tag: "Redirect"; readonly href: string; readonly at: AnyRoute }
  | { readonly _tag: "Refused"; readonly at: AnyRoute; readonly cause: Cause.Cause<unknown> }

/** A route of a branch to guard, with its address decoded. */
export interface GuardedRoute {
  readonly route: AnyRoute
  readonly params: Values
  readonly search: Values
}

/**
 * Runs the guards of a branch (its layouts, outermost first, then its page), each with
 * what the ones before it gave over `start`. `reuse` gives what a route's guards gave
 * before, when it may be kept (a layout that stays, for the same session): its guards
 * do not run again. `passed` is told what each route's guards gave, for that reuse.
 */
export const runGuards = Effect.fn("Route.runGuards")(function*(
  branch: ReadonlyArray<GuardedRoute>,
  url: URL,
  start: Context.Context<never>,
  reuse: (at: GuardedRoute) => Context.Context<never> | undefined = () => undefined,
  passed: (at: GuardedRoute, context: Context.Context<never>) => void = () => undefined,
  scopeFor?: (at: GuardedRoute) => Scope.Scope | undefined,
): Effect.fn.Return<GuardOutcome, never, Scope.Scope> {
  const scope = yield* Effect.scope
  let context = start
  for (const at of branch) {
    const kept = reuse(at)
    if (kept) {
      context = kept
      passed(at, context)
      continue
    }
    const branchScope = scopeFor?.(at) ?? scope
    for (const one of at.route.guards) {
      // What it needs is in `context`: the app's services and what the guards before it
      // gave, which the route's types required of the app.
      const ran = unsafeCoerce<Effect.Effect<Context.Context<never>, unknown>>(
        Effect.provide(one.run({ scope, branchScope, url, params: at.params, search: at.search }),
          ContextModule.add(context, Scope.Scope, branchScope)),
      )
      const exit = yield* Effect.exit(ran)
      if (Exit.isSuccess(exit)) {
        // What the guard gives, never the Scope or the span it ran with: a guard that
        // hands back its whole context would give them to every load after it.
        context = ContextModule.merge(context, appServices(exit.value))
        continue
      }
      if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt
      const failure = Cause.findError(exit.cause)
      if (Result.isSuccess(failure) && failure.success instanceof Redirect) {
        return { _tag: "Redirect", href: failure.success.href, at: at.route }
      }
      return { _tag: "Refused", at: at.route, cause: exit.cause }
    }
    passed(at, context)
  }
  return { _tag: "Open", context }
})

type GuardOut<G> = G extends Guard<infer Out, any, any> ? Out : never
type GuardError<G> = G extends Guard<any, infer E, any> ? E : never
type GuardIn<G> = G extends Guard<any, any, infer In> ? Exclude<In, Scope.Scope> : never
/** What the guards of a route need, in their order: each may use what those before it give. */
type GuardsNeed<G extends Guards, Given = never> = number extends G["length"] ? Exclude<GuardIn<G[number]>, Given>
  : G extends readonly [infer Head, ...infer Tail extends Guards]
  ? Exclude<GuardIn<Head>, Given> | GuardsNeed<Tail, Given | GuardOut<Head>>
  : never
/** What a route's guards give its branch. */
type GuardsGive<G extends Guards> = number extends G["length"] ? never : GuardOut<G[number]>

// Options -----------------------------------------------------------------------

/** How long a route's data is fresh: its `staleTime`, or what its response's
 * `Cache-Control` says. */
export const FreshnessMode = Schema.Literals(["staleTime", "http"])
export type FreshnessMode = typeof FreshnessMode.Type

/** Where a route's data comes from, and what says what it is and how long it is
 * fresh: its `load`, which returns either an Effect of its own (with the route's key,
 * tags and timing) or a query's entry (`Route.query`), whose cache says all three, so
 * the route says none of them.
 *
 * The function itself must do nothing but say which: the router calls it to learn
 * whether an address reads a query's entry before it loads anything, and calls it
 * again to load. The work goes inside the Effect it returns (`Effect.suspend`,
 * `Effect.gen`), never in its body. */
type DataSource<Params extends Values, Search extends Values, Data, E, R> =
  | {
    readonly load: (context: LoadContext<Params, Search>) => Effect.Effect<Data, E, R> | RouteOutput<Data, E, R>
    /** What the data is, as a key of the store: the thing it is, not the
     * address it was loaded at (`project:42`). Routes that give one key share one
     * value, so a change seen on one is what Back finds on the other. Defaults to
     * the route's id with the path and the query. Each resource is kept under this
     * key and its own name. */
    readonly key?: (context: { readonly params: Params; readonly search: Search; readonly url: URL }) => string
    /** Names this data answers to, besides its key, for an action's `invalidates`
     * (a list of projects: `projects`). */
    readonly tags?: (context: { readonly params: Params; readonly search: Search; readonly data: Data }) => ReadonlyArray<string>
    /** How long a loaded result (and each resource) is fresh. A stale one is shown at
     * once and loaded again behind it. Defaults to 30 seconds. */
    readonly staleTime?: Duration.Input
    /** `staleTime` (the default) or `http`: how long the data is fresh, and how long it
     * may then be drawn while it loads again, are what the response's `Cache-Control`
     * says (handed to `respond`). A response that says nothing falls back to `staleTime`. */
    readonly freshness?: FreshnessMode
  }
  | {
    /** The data, read from a query (its entry in the store): `({ params }) => Route.query(ProjectById, { id: params.id })`,
     * a description of which entry an address reads. The router asks it before any
     * load (to key the data, share one fetch, ship it from a server), so it runs
     * nothing: `Route.query` only builds the pair. */
    readonly load: (context: LoadContext<Params, Search>) => RouteQuery<Data, E, R>
    readonly key?: never
    readonly tags?: never
    readonly staleTime?: never
    readonly freshness?: never
  }

type RouteOptions<
  Id extends string,
  Params extends Values,
  Search extends Values,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions = {},
  Ch extends ReadonlyArray<AnyRoute> = [],
  G extends Guards = [],
> = DataSource<Params, Search, Data, E, R> & {
  readonly id: Id
  /** Run in their order, before anything of the branch loads (its own data, its
   * children's, its resources, an action sent to it): see `Route.guard`. A layout's
   * guards stay passed while its children change, for one session and its params. */
  readonly guards?: G
  /** What changes this route's page can send, by name. */
  readonly actions?: (builder: ActionBuilder<Params, Data, Search>) => Acts
  readonly resources?: (context: { readonly data: Data; readonly params: Params; readonly search: Search }) => Res
  readonly persist?: NoInfer<Persist<Data, Res>>
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: E) => ErrorPlacement)
  /** Routes nested in this one, which is then their layout: its data loads beside
   * theirs and stays while they change, and a renderer draws the child inside it. A
   * layout is not a page by itself; a child at its own path is its index. Children
   * give their whole path, the layout's included, and declare its params too, so
   * the layout's params reach them typed. Moving between two children of one
   * layout leaves the layout in place, with what it holds. */
  readonly children?: Ch
}

type SegmentField = Schema.ConstraintCodec<unknown, string> & {
  readonly "~encoded.optionality": "required"
  readonly "~type.optionality": "required"
}

export interface ParamsSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string>>> {
  readonly fields: Readonly<Record<string, SegmentField>>
}

/** A query's fields, each a codec from its text in the URL (`Schema.NumberFromString`,
 * `Schema.optional(Schema.String)`). The first value of each name is decoded; names
 * the schema does not have are ignored. Like the params', it needs no services. */
export interface SearchSchema extends Schema.ConstraintCodec<Values, Readonly<Record<string, string | undefined>>> {
  readonly fields: Readonly<Record<string, Schema.Top>>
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
  Acts extends Actions,
  Ch extends ReadonlyArray<AnyRoute>,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, S["Type"], DecodedSearch<SS>, Data, E, R, Res, Acts, Ch, G>
  & {
    readonly params: S & CheckKeys<NoInfer<Path>, NoInfer<S>>
    /** The query's fields, typed: what the loader, the key, the actions and the views
     * receive, and what `href` asks for. */
    readonly search?: SS
  }
type WithoutParams<
  Path extends string,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  Ch extends ReadonlyArray<AnyRoute>,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, {}, DecodedSearch<SS>, Data, E, R, Res, Acts, Ch, G>
  & { readonly params?: never; readonly search?: SS }
  & ([PathKeys<NoInfer<Path>>] extends [never] ? unknown : never)

export const runLoader = Symbol("runRouteLoader")

/** What `href` takes for the query: nothing without a `search` schema, an optional
 * `{ search }` when every field of it is optional, a required one otherwise. */
type SearchOption<Search extends Values> = [keyof Search] extends [never] ? []
  : {} extends Search ? [options?: { readonly search?: Search }]
  : [options: { readonly search: Search }]

type Href<Params extends Values, Search extends Values, Out> = [keyof Params] extends [never]
  ? (...options: SearchOption<Search>) => Out
  : <Input extends Params>(params: Input & Record<Exclude<keyof Input, keyof Params>, never>, ...options: SearchOption<Search>) => Out

/** Why an address could not be built: a param or a query field the route's schema
 * would not encode, or that makes no path segment. */
export type HrefError = InvalidRouteParams | InvalidSearch | HrefEncoderError
/** Why a route's key could not be worked out synchronously. */
export type CacheKeyError = InvalidQueryArgs | AsyncQueryKey | QueryKeyDefect

type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {}
type DecodedSearch<SS extends SearchSchema | undefined> = SS extends SearchSchema ? SS["Type"] : {}

/** What every route has, whatever its params, data and errors. */
export interface AnyRoute {
  readonly id: string
  readonly path: string
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  readonly commitWhen: CommitWhen
  readonly persistSpec: Persist<unknown, Resources> | undefined
  /** The schema an address's load says its data has (`Route.output`), if it says one:
   * what the data is kept and shipped with. Asked of the load without running anything. */
  readonly dataSchemaOf: (params: Values, url: URL, search: Values) => Schema.Codec<unknown, unknown> | undefined
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly keyOf: (params: Values, url: URL, search: Values) => string
  readonly tagsOf: (params: Values, data: unknown, search: Values) => ReadonlyArray<string>
  readonly actionsOf: Actions
  readonly resourcesOf: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly children: ReadonlyArray<AnyRoute>
  /** What runs before the branch loads, in order. */
  readonly guards: Guards
  /** The query an address reads its data from, when the route's `load` returns one
   * (`Route.query`): asked of the load without running anything. Null otherwise. */
  readonly prepareKey?: (params: Values, url: URL, search: Values) => Effect.Effect<void>
  readonly queryOf: (params: Values, url: URL, search: Values) => AnyRouteQuery | null
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
}

type CacheKeyContext<P, S> = { readonly params: P; readonly url: URL } &
  ([keyof S] extends [never] ? { readonly search?: {} } : { readonly search: S })

export interface DefinedRoute<
  Path extends string,
  S extends ParamsSchema | undefined,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources = {},
  Acts extends Actions = {},
  Ch extends ReadonlyArray<AnyRoute> = [],
  SS extends SearchSchema | undefined = undefined,
  G extends Guards = [],
> extends AnyRoute {
  readonly id: Id
  readonly path: Path
  readonly params: S
  readonly search: SS
  /** Loads the data: the route's loader, or its query's `get`. */
  readonly load: (context: LoadContext<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<Data, E, R>
  /** The route's address: its params encoded into the path, its query into `?…`.
   * Synchronous, since a view calls it as it draws. Built from values the route's
   * types already checked, it cannot fail but where a schema refuses to encode (a
   * check on its encoded side) or a param encodes to no segment (`""`, `.`): then it
   * throws that `HrefError`: with `cacheKey`, the router's only throws. `link` says it
   * in E instead. */
  readonly href: Href<Decoded<S>, DecodedSearch<SS>, string>
  /** The same address as an Effect, its failure typed: `HrefError`. */
  readonly link: Href<Decoded<S>, DecodedSearch<SS>, Effect.Effect<string, InvalidRouteParams | InvalidSearch>>
  /** The same as a Result, for code that is not an Effect and will not throw. */
  readonly hrefResult: Href<Decoded<S>, DecodedSearch<SS>, Result.Result<string, HrefError>>
  /** The key for this route's data, for synchronous codecs. Throws what
   * `cacheKeyResult` says: AsyncQueryKey if the query arguments require asynchronous
   * encoding, InvalidQueryArgs if they are invalid, QueryKeyDefect if their codec died. */
  readonly cacheKey: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => CacheKey<Data>
  /** The same as a Result, for code that is not an Effect and will not throw. */
  readonly cacheKeyResult: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => Result.Result<CacheKey<Data>, CacheKeyError>
  /** The canonical key for store reads and writes, including asynchronous codecs. */
  readonly cacheKeyEffect: (context: CacheKeyContext<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<CacheKey<Data>, InvalidQueryArgs>
  /** Types only. */
  readonly "~types": {
    readonly params: Decoded<S>
    readonly search: DecodedSearch<SS>
    readonly data: Data
    /** The load's errors and its guards'. */
    readonly error: E | GuardError<G[number]>
    /** What the branch needs from the app: its own and its children's, but what its
     * guards give it and the router's own store (a load's `Query.get` reads it), and
     * what the guards themselves need. */
    readonly services:
      | Exclude<R | ResourceServices<Res> | ActionServices<Acts> | ServicesOf<Ch[number]>, GuardsGive<G> | Store>
      | GuardsNeed<G>
    readonly actions: Acts
    readonly children: Ch[number]
    readonly resources: ResourceStates<Res>
  }
}

export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P } } ? P : never
export type SearchOf<Rt> = Rt extends { readonly "~types": { readonly search: infer S } } ? S : never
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

const DEFAULT_STALE = Duration.seconds(30)

/** The options of any route, its own types erased: what `define` reads once the
 * overloads have checked them. Its callbacks take what `match` decoded with this
 * route's own schemas, which is what they were typed for. */
interface ErasedSpec {
  readonly path: string
  readonly id: string
  readonly params?: ParamsSchema
  readonly search?: SearchSchema
  readonly load?: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown> | AnyRouteQuery | AnyRouteOutput
  readonly key?: (context: { readonly params: Values; readonly search: Values; readonly url: URL }) => string
  readonly actions?: (builder: ActionBuilder<Values, unknown, Values>) => Actions
  readonly tags?: (context: { readonly params: Values; readonly search: Values; readonly data: unknown }) => ReadonlyArray<string>
  readonly resources?: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly persist?: Persist<unknown, Resources>
  readonly commit?: CommitWhen
  readonly onLoadError?: ErrorPlacement | ((error: unknown) => ErrorPlacement)
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  readonly children?: ReadonlyArray<AnyRoute>
  readonly guards?: Guards
}

/** The `{ search }` an address is asked with, as it comes to the implementation. */
const SearchArgument = Schema.Struct({ search: Schema.optional(Values) })

function define<
  const Path extends string,
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  path: Path,
  options: WithParams<Path, S, Id, Data, E, R, Res, Acts, Ch, SS, G>,
): DefinedRoute<Path, S, Id, Data, E, R, Res, Acts, Ch, SS, G>
function define<
  const Path extends string,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  path: Path,
  options: WithoutParams<Path, Id, Data, E, R, Res, Acts, Ch, SS, G>,
): DefinedRoute<Path, undefined, Id, Data, E, R, Res, Acts, Ch, SS, G>
function define<
  const Path extends string,
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: { readonly path: Path } & WithParams<Path, S, Id, Data, E, R, Res, Acts, Ch, SS, G>,
): DefinedRoute<Path, S, Id, Data, E, R, Res, Acts, Ch, SS, G>
function define<
  const Path extends string,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const Ch extends ReadonlyArray<AnyRoute> = [],
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: { readonly path: Path } & WithoutParams<Path, Id, Data, E, R, Res, Acts, Ch, SS, G>,
): DefinedRoute<Path, undefined, Id, Data, E, R, Res, Acts, Ch, SS, G>
function define(input: string | object, options?: object): unknown {
  // The overloads checked the options against the route's own types; from here on
  // they are read erased (see ErasedSpec).
  const spec = unsafeCoerce<ErasedSpec>(typeof input === "string" ? { ...options, path: input } : input)
  const placement = spec.onLoadError ?? "origin"
  // The entry of which query an address reads, for a route whose data is a query's:
  // asked of its `load`, which only says it, before any load. Asked once per address
  // (its decoded params, which a navigation keeps). An Effect it returns instead is
  // let go unrun: it runs only to load.
  const never = new AbortController().signal
  const asked = new WeakMap<object, Map<string, AnyRouteQuery | AnyRouteOutput | null>>()
  const describedAt = (params: Values, url: URL, search: Values = {}): AnyRouteQuery | AnyRouteOutput | null => {
    const byHref = asked.get(params) ?? new Map<string, AnyRouteQuery | AnyRouteOutput | null>()
    asked.set(params, byHref)
    const known = byHref.get(url.href)
    if (known !== undefined) return known
    if (!spec.load) return null
    // A description that throws as it is built says nothing here: run, it is a defect.
    const built = Option.liftThrowable(spec.load)({ params, search, url, signal: never })
    const found = Option.isSome(built) && (isRouteQuery(built.value) || isRouteOutput(built.value)) ? built.value : null
    byHref.set(url.href, found)
    return found
  }
  const queryAt = (params: Values, url: URL, search: Values = {}): AnyRouteQuery | null => {
    const said = describedAt(params, url, search)
    return isRouteQuery(said) ? said : null
  }
  // A match owns its descriptor and encoded key, including effectful argument codecs.
  const resolved = new WeakMap<AnyRouteQuery, string | null>()
  const prepareKey = (params: Values, url: URL, search: Values) => {
    const query = queryAt(params, url, search)
    return query && !resolved.has(query)
      ? Effect.map(Effect.option(Query.entryKey(query.source.definition, query.args)), (key) => {
        resolved.set(query, Option.getOrNull(key))
      })
      : Effect.void
  }
  // A query's loader is its fetcher, handed what a loader is: the router reads it
  // through the store under the entry's key, with the query's timing.
  const loader = (context: LoadContext): Effect.Effect<unknown, unknown, unknown> => {
    const asked = queryAt(context.params, context.url, context.search)
    const made = asked ?? spec.load!(context)
    if (isRouteOutput(made)) return made.effect
    if (!isRouteQuery(made)) return made
    const built = made
    return Effect.gen(function*() {
      // Arguments that name no entry (a check the types could not make) are a bug of
      // the route's: a defect, never a read of another entry.
      if (resolved.get(built) == null) yield* Effect.orDie(Query.entryKey(built.source.definition, built.args))
      const fetcher = yield* built.source
      return yield* fetcher(built.args, {
        signal: context.signal,
        cache: context.cache ?? "default",
        respond: context.respond ?? (() => undefined),
      })
    })
  }
  // Without a key: the address the route itself matched. A layout matches only its
  // prefix, so its pages, and their queries, never change what it is.
  const keyOf = (params: Values, url: URL, search: Values = {}) => {
    const query = queryAt(params, url, search)
    if (query) return (resolved.has(query) ? resolved.get(query) : Query.keyOf(query.source.definition, query.args)) ?? `${spec.id}:${url.pathname}${url.search}`
    if (spec.key) return spec.key({ params, search, url })
    if (!spec.children?.length) return `${spec.id}:${url.pathname}${url.search}`
    const own = spec.path === "/" ? 1 : spec.path.split("/").length
    return `${spec.id}:${url.pathname.split("/").slice(0, own).join("/") || "/"}`
  }

  const cacheKeyEffect = Effect.fnUntraced(function*({ params, search = {}, url }: { params: Values; search?: Values; url: URL }) {
    const query = queryAt(params, url, search)
    if (!query) return keyOf(params, url, search)
    return resolved.get(query) ?? (yield* Query.entryKey(query.source.definition, query.args))
  })
  const cacheKeyResult = (address: { params: Values; search?: Values; url: URL }): Result.Result<string, CacheKeyError> => {
    const exit = synchronousExit(cacheKeyEffect(address))
    if (Exit.isSuccess(exit)) return Result.succeed(exit.value)
    const failure = Cause.findError(exit.cause)
    if (Result.isSuccess(failure)) return Result.fail(failure.success)
    const defect = Cause.findDefect(exit.cause)
    return Result.fail(
      Result.isSuccess(defect) && Cause.isAsyncFiberError(defect.success)
        ? new AsyncQueryKey({ routeId: spec.id })
        : new QueryKeyDefect({ routeId: spec.id, cause: exit.cause }),
    )
  }

  const link = Effect.fnUntraced(function*(...args: ReadonlyArray<unknown>) {
    let path = spec.path
    if (spec.params) {
      const schema = spec.params
      const encoded = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(args[0] ?? {}).pipe(
        Effect.mapError((error) => new InvalidRouteParams({ path: spec.path, ...addressIssues(error, schema.fields) })),
      )
      const parts: Array<string> = []
      for (const part of spec.path.split("/")) {
        if (!part.startsWith(":")) {
          parts.push(part)
          continue
        }
        const key = part.slice(1)
        const value = encoded[key]
        const segment = value && value !== "." && value !== ".." ? encodeSegment(value) : Option.none()
        if (Option.isNone(segment)) return yield* new InvalidRouteParams({ path: spec.path, fields: [key] })
        parts.push(segment.value)
      }
      path = parts.join("/")
    }
    const search = spec.search
    const given = Option.getOrUndefined(Schema.decodeUnknownOption(SearchArgument)(args[spec.params ? 1 : 0]))?.search
    if (!search || given === undefined) return path
    const values = yield* Schema.encodeUnknownEffect(search, { errors: "all" })(given).pipe(
      Effect.mapError((error) => new InvalidSearch({ path: spec.path, ...addressIssues(error, search.fields) })),
    )
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(values)) if (value !== undefined) query.set(key, value)
    return query.size ? `${path}?${query}` : path
  })
  const hrefResult = (...args: ReadonlyArray<unknown>): Result.Result<string, HrefError> => {
    const exit = synchronousExit(link(...args))
    if (Exit.isSuccess(exit)) return Result.succeed(exit.value)
    const failure = Cause.findError(exit.cause)
    if (Result.isSuccess(failure)) return Result.fail(failure.success)
    const defect = Cause.findDefect(exit.cause)
    return Result.fail(new HrefEncoderError({ path: spec.path, asynchronous: Result.isSuccess(defect) && Cause.isAsyncFiberError(defect.success) }))
  }

  return {
    ...spec,
    params: spec.params,
    search: spec.search,
    staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
    freshness: spec.freshness ?? "staleTime",
    commitWhen: spec.commit ?? "when-ready",
    // A query's data is kept with its own schema, unless the route names another.
    persistSpec: spec.persist,
    dataSchemaOf: (params: Values, url: URL, search: Values = {}) => {
      const said = describedAt(params, url, search)
      return isRouteOutput(said) ? said.schema : undefined
    },
    prepareKey,
    queryOf: queryAt,
    placementOf: (error: unknown) => typeof placement === "function" ? placement(error) : placement,
    tagsOf: (params: Values, data: unknown, search: Values = {}) => spec.tags ? spec.tags({ params, search, data }) : [],
    actionsOf: spec.actions ? spec.actions({ action: (action) => action }) : {},
    keyOf,
    cacheKeyResult,
    // The synchronous facade, as `href` is: it throws what the Result says.
    cacheKey: (address: { params: Values; search?: Values; url: URL }) => Result.getOrThrow(cacheKeyResult(address)),
    cacheKeyEffect,
    resourcesOf: (context: { data: unknown; params: Values; search: Values }) => spec.resources ? spec.resources(context) : {},
    children: spec.children ?? [],
    guards: spec.guards ?? [],
    // A query's loader is its `get`: what reads the cache, fetching when it must.
    load: loader,
    [runLoader]: loader,
    hrefResult,
    // Worked out when the Effect runs, never as it is made.
    link,
    // The router throws here and in `cacheKey`, its two synchronous facades, and nowhere
    // else: a view draws a link synchronously, and an address its types allowed that its
    // schema still refused is a bug of the app's.
    href: (...args: ReadonlyArray<unknown>) => Result.getOrThrow(hrefResult(...args)),
  }
}

export const Route = { define, output, query, guard, redirect }

// Matching ------------------------------------------------------------------

export type Match =
  | { readonly route: AnyRoute; readonly params: Values; readonly search: Values; readonly invalid: null }
  | {
    readonly route: AnyRoute
    readonly params: {}
    readonly search: {}
    readonly invalid: InvalidRouteParams | InvalidSearch
  }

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
/** The intents declared more than once on one branch (by a route and by one under
 * it), each with the ids of the routes that declare it, outermost first. */
export function sharedIntents(
  routes: ReadonlyArray<AnyRoute>,
  above: ReadonlyArray<AnyRoute> = [],
): ReadonlyArray<{ readonly intent: string; readonly routeIds: ReadonlyArray<string> }> {
  return routes.flatMap((route) => {
    const own = Object.keys(route.actionsOf).flatMap((intent) => {
      const declaring = above.filter((layout) => intent in layout.actionsOf)
      return declaring.length ? [{ intent, routeIds: [...declaring, route].map((one) => one.id) }] : []
    })
    return [...own, ...sharedIntents(route.children, [...above, route])]
  })
}

export function flatten(routes: ReadonlyArray<AnyRoute>): ReadonlyArray<AnyRoute> {
  return routes.flatMap((route) => [route, ...flatten(route.children)])
}

const decodeSegment = Option.liftThrowable(decodeURIComponent)
const encodeSegment = Option.liftThrowable(encodeURIComponent)

/** The address's raw segments for a route's params: undecodable or empty ones are
 * named, since no schema can say anything of them. */
function rawParams({ parts }: Selected, actual: ReadonlyArray<string>) {
  const raw: Record<string, string> = Object.create(null)
  const malformed: Array<string> = []
  for (const [i, part] of parts.entries()) {
    if (!part.startsWith(":")) continue
    const key = part.slice(1)
    // A segment that is not valid percent-encoding is none: decodeURIComponent throws.
    const decoded = decodeSegment(actual[i]!)
    if (Option.isSome(decoded) && decoded.value) raw[key] = decoded.value
    else malformed.push(key)
  }
  return { raw, malformed }
}

/** The fields a schema's failure names, or all of them when it names none. */
const addressIssues = (error: Schema.SchemaError, fields: Readonly<Record<string, unknown>>) => {
  const issues = validationIssues(error.issue)
  const keys = [...new Set(issues.map((item) => item.path[0]).filter((key): key is string => typeof key === "string"))]
  return { fields: keys.length ? keys : Object.keys(fields), issues }
}

/** The query as a search schema reads it: the first value of each name. */
const rawSearch = (url: URL) => {
  const raw: Record<string, string> = Object.create(null)
  for (const [name, value] of url.searchParams) if (!(name in raw)) raw[name] = value
  return raw
}

/** Decodes a route's params and its query with its schemas, which may be
 * asynchronous: the router waits for them before the loader runs. Neither needs
 * services. */
const decodeAt = Effect.fnUntraced(function*(selected: Selected, actual: ReadonlyArray<string>, url: URL) {
  const { route } = selected
  const { raw, malformed } = rawParams(selected, actual)
  const refused = (invalid: InvalidRouteParams | InvalidSearch): Match => ({ route, params: {}, search: {}, invalid })
  if (malformed.length) return refused(new InvalidRouteParams({ path: route.path, fields: malformed }))
  const schema = route.params
  const params = schema
    ? yield* Effect.result(Schema.decodeUnknownEffect(schema, { errors: "all" })(raw))
    : Result.succeed<Values>(raw)
  if (Result.isFailure(params)) {
    return refused(new InvalidRouteParams({ path: route.path, ...addressIssues(params.failure, schema!.fields) }))
  }
  const searchSchema = route.search
  const search = searchSchema
    ? yield* Effect.result(Schema.decodeUnknownEffect(searchSchema, { errors: "all" })(rawSearch(url)))
    : Result.succeed<Values>({})
  if (Result.isFailure(search)) {
    return refused(new InvalidSearch({ path: route.path, ...addressIssues(search.failure, searchSchema!.fields) }))
  }
  if (route.prepareKey) yield* route.prepareKey(params.success, url, search.success)
  return { route, params: params.success, search: search.success, invalid: null } satisfies Match
})

export type Chain = { readonly layouts: ReadonlyArray<Match & { invalid: null }>; readonly page: Match }

/** The page an address leads to, with its params decoded. */
export const match = (routes: ReadonlyArray<AnyRoute>, url: URL): Effect.Effect<Match | null> =>
  Effect.map(matchChain(routes, url), (chain) => chain?.page ?? null)

/** The page and the layouts around it, each with its own params decoded. A layout
 * whose params do not decode is left out: its page says why. */
export const matchChain = Effect.fnUntraced(function*(routes: ReadonlyArray<AnyRoute>, url: URL): Effect.fn.Return<Chain | null> {
  const actual = segments(url.pathname)
  const chain = chainOf(routes, actual)
  if (!chain) return null
  // A layout whose params do not decode stops the chain there: it is the page that
  // says why, under the layouts above it, and nothing below it loads.
  const layouts: Array<Match & { invalid: null }> = []
  for (const layout of chain.layouts) {
    const decoded = yield* decodeAt(layout, actual, url)
    if (decoded.invalid !== null) return { layouts, page: decoded } satisfies Chain
    layouts.push(decoded)
  }
  return { layouts, page: yield* decodeAt(chain.page, actual, url) } satisfies Chain
})
