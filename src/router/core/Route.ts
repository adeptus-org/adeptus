import { Array as Arr, Boolean as Bool, Cause, Duration, Effect, Match as Matching, Option, Predicate, Result, Schema, Scope } from "effect"
import { Context as ContextModule } from "effect"
import type { Context } from "effect"
import { unsafeCoerce } from "./coerce"
import type { RouteId } from "./Ids"
import { appServices } from "./services"
import { synchronousResult } from "./synchronous"
import type { CacheKey, Store } from "./Store"
import { AsyncQueryKey, HrefEncoderError, InvalidQueryArgs, InvalidRouteParams, InvalidSearch, InvalidTree, LoadError, QueryKeyDefect, RouteNotMounted, validationIssues } from "./errors"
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

/** Data a screen can be drawn without: each starts as soon as its route's data is
 * here, and arrives by itself. The keys are the app's. Each is a query's entry
 * (`Route.query(NotesOf, { … })`): shared by every screen and route that reads it,
 * made old by the query's `invalidate`, kept and shipped with its schemas. Something
 * asynchronous and the client's alone is a query whose Layer only the client has, or
 * the view's own work. */
export type Resource = { readonly _tag: "RouteQuery"; readonly args: unknown }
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
  readonly [K in keyof Res]: Res[K] extends RouteQuery<infer A, infer E, any> ? ResourceState<A, E> : never
}

type ResourceServices<Res> = Res[keyof Res] extends infer T ? T extends RouteQuery<infer _A, infer _E, infer R> ? R
  : never
  : never

// Persist ---------------------------------------------------------------------

/** `persist: true` keeps the route's data, and its resources, in the history entry
 * too, each encoded with its own query's `success`: a load of its own (an Effect) is
 * not kept. A reload of the page, or a traversal into a fresh document, then draws
 * what the entry holds at once and loads it again behind it (stale-while-revalidate).
 * A value that cannot be encoded, does not fit the browser's limit, or no longer
 * decodes is dropped, and the page loads as it would without it. The entry is this
 * one's: another tab, or a link to the same address, starts from the network. */
export type Persist = boolean

// Forms and links -------------------------------------------------------------

/** A form's fields, by name, as an action receives them before its own schema. */
export const FormFields = Schema.Record(Schema.String, Schema.String)
export type FormFields = typeof FormFields.Type

/**
 * How an action of a page is doing, for the view that shows it: nothing to say,
 * running (with the fields sent), or failed (with what to tell). A view matches on
 * it (`ActionStatus.match`), so each case has only what that case knows.
 */
export const ActionStatus = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  /** The fields sent, while it runs. */
  Schema.TaggedStruct("Pending", { input: FormFields }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type ActionStatus = typeof ActionStatus.Type

/** How a link to an address is doing, for the view that shows it. */
export const LinkStatus = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Loading", {}),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]).pipe(Schema.toTaggedUnion("_tag"))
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

/** The tree the router runs with, as its guards see it: what a redirect to a route
 * finds its address in. Given by the router; none outside one. */
export const CurrentTree = ContextModule.Reference<Option.Option<RouteTree>>("effect-router/CurrentTree", {
  defaultValue: () => Option.none(),
})

/**
 * Leads elsewhere instead of opening the route: a click ends at the address with no
 * entry of the guarded address in the history; Back or a reload replace it; a
 * server answers 302. The address is a string, or a route of the app with its params
 * and `{ search }`, typed by it: `Route.redirect(login, { search: { next } })`, its
 * address where the router's tree mounts it. A route the tree does not mount, or
 * params its schema will not encode, are a bug of the app's: a defect.
 */
function redirect(href: string): Effect.Effect<never, Redirect>
function redirect<R extends AnyRoute>(route: R, ...args: HrefArgs<R>): Effect.Effect<never, Redirect>
function redirect(target: string | AnyRoute, ...args: ReadonlyArray<unknown>): Effect.Effect<never, Redirect> {
  return Matching.value(target).pipe(
    Matching.when(Matching.string, (href) => Effect.fail(new Redirect({ href }))),
    Matching.orElse((route) =>
      Effect.flatMap(CurrentTree, (tree) =>
        Option.match(tree, {
          onNone: () => Effect.die(new RouteNotMounted({ routeId: route.id })),
          // Read erased: `HrefArgs` typed the arguments by the route.
          onSome: (mounted) => unsafeCoerce<(route: AnyRoute, ...args: ReadonlyArray<unknown>) => Effect.Effect<string, HrefError>>(mounted.link)(route, ...args),
        })).pipe(Effect.orDie, Effect.flatMap((href) => Effect.fail(new Redirect({ href }))))
    ),
  )
}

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
  run: unsafeCoerce<Guard<Out, Exclude<E, Redirect>, In>["run"]>(
    Matching.value(run).pipe(Matching.when(Effect.isEffect, (effect) => () => effect), Matching.orElse((made) => made)),
  ),
})

/** How a branch's guards went: open, with the services they gave; led elsewhere; or
 * refused, at the route whose guard refused, with its error (a defect is `Cause`). A
 * union of Effects' outcomes, not data: it carries a context. */
export type GuardOutcome =
  | { readonly _tag: "Open"; readonly context: Context.Context<never> }
  | { readonly _tag: "Redirect"; readonly href: string; readonly at: MountedRoute }
  | { readonly _tag: "Refused"; readonly at: MountedRoute; readonly cause: Cause.Cause<unknown> }

/** A route of a branch to guard, with its address decoded. */
export interface GuardedRoute {
  readonly route: MountedRoute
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
  scopeFor: (at: GuardedRoute) => Scope.Scope | undefined = () => undefined,
): Effect.fn.Return<GuardOutcome, never, Scope.Scope> {
  const scope = yield* Effect.scope
  /** One guard, with what the ones before it gave. Fails with how the branch ends,
   * if it does not pass. */
  const guarding = (at: GuardedRoute, branchScope: Scope.Scope) => (context: Context.Context<never>, one: AnyGuard) =>
    // What it needs is in `context`: the app's services and what the guards before it
    // gave, which the route's types required of the app.
    unsafeCoerce<Effect.Effect<Context.Context<never>, unknown>>(
      Effect.provide(one.run({ scope, branchScope, url, params: at.params, search: at.search }),
        ContextModule.add(context, Scope.Scope, branchScope)),
    ).pipe(Effect.matchCauseEffect({
      // What the guard gives, never the Scope or the span it ran with: a guard that
      // hands back its whole context would give them to every load after it.
      onSuccess: (given) => Effect.succeed(ContextModule.merge(context, appServices(given))),
      onFailure: (cause) => Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.interrupt,
        onFalse: () => Effect.fail(stopped(at.route, cause)),
      }),
    }))
  /** A route's guards, in order: or what they gave before, when it may be kept. */
  const through = (context: Context.Context<never>, at: GuardedRoute) =>
    Option.match(Option.fromNullishOr(reuse(at)), {
      onSome: (kept) => Effect.succeed(kept),
      onNone: () => Effect.reduce(at.route.guards, () => context, guarding(at, scopeFor(at) ?? scope)),
    }).pipe(Effect.tap((given) => Effect.sync(() => passed(at, given))))
  return yield* Effect.reduce(branch, () => start, through).pipe(
    Effect.match({
      onSuccess: (context): GuardOutcome => ({ _tag: "Open", context }),
      onFailure: (outcome) => outcome,
    }),
  )
})

/** How a guard that did not pass ends its branch: led elsewhere, if it failed with a
 * `Redirect`, or refused, with whatever else it failed or died with. */
const stopped = (at: MountedRoute, cause: Cause.Cause<unknown>): GuardOutcome =>
  Option.match(Option.filter(Cause.findErrorOption(cause), Schema.is(Redirect)), {
    onSome: (redirect) => ({ _tag: "Redirect", href: redirect.href, at }),
    onNone: () => ({ _tag: "Refused", at, cause }),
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
    readonly load: (context: LoadContext<Params, Search>) => Effect.Effect<Data, E, R>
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
  readonly persist?: Persist
  /** Defaults to `when-ready`. */
  readonly commit?: CommitWhen
  /** Only a `when-ready` navigation whose URL has not moved can show the error
   * at its origin; every other one shows it at the destination. Defaults to `origin`. */
  readonly onLoadError?: ErrorPlacement | ((error: E) => ErrorPlacement)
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

type WithParams<
  S extends ParamsSchema,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, S["Type"], DecodedSearch<SS>, Data, E, R, Res, Acts, G>
  & {
    /** The params of the address it is mounted at, the layouts' above it included:
     * the app's tree checks that its path names these and no other. */
    readonly params: S
    /** The query's fields, typed: what the loader, the key, the actions and the views
     * receive, and what a link to it asks for. */
    readonly search?: SS
  }
type WithoutParams<
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources,
  Acts extends Actions,
  SS extends SearchSchema | undefined,
  G extends Guards,
> =
  & RouteOptions<Id, {}, DecodedSearch<SS>, Data, E, R, Res, Acts, G>
  & { readonly params?: never; readonly search?: SS }

export const runLoader = Symbol("runRouteLoader")
/** How a route is mounted at a path of a tree: the router's own, never the app's. */
export const mountRoute = Symbol("mountRoute")

/** What a link takes for the query: nothing without a `search` schema, an optional
 * `{ search }` when every field of it is optional, a required one otherwise. */
type SearchOption<Search> = [keyof Search] extends [never] ? []
  : {} extends Search ? [options?: { readonly search?: Search }]
  : [options: { readonly search: Search }]

/** What a link to a route takes after the route: its params (none without a schema),
 * and its query. Typed by the route alone, wherever it is mounted. */
export type HrefArgs<Rt> = [keyof ParamsOf<Rt>] extends [never] ? SearchOption<SearchOf<Rt>>
  : [params: ParamsOf<Rt>, ...SearchOption<SearchOf<Rt>>]

/** Why an address could not be built: a param or a query field the route's schema
 * would not encode, one that makes no path segment, or a route the tree does not mount. */
export type HrefError = InvalidRouteParams | InvalidSearch | HrefEncoderError | RouteNotMounted
/** Why a route's key could not be worked out synchronously. */
export type CacheKeyError = InvalidQueryArgs | AsyncQueryKey | QueryKeyDefect

type Decoded<S extends ParamsSchema | undefined> = S extends ParamsSchema ? S["Type"] : {}
type DecodedSearch<SS extends SearchSchema | undefined> = SS extends SearchSchema ? SS["Type"] : {}

/** What every route has, whatever its params, data and errors: a descriptor of what an
 * address loads, with no address of its own. The app's tree (`Route.tree`) gives it its
 * path and its place. */
export interface AnyRoute {
  readonly id: RouteId
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly [mountRoute]: (path: string, children: ReadonlyArray<MountedRoute>) => MountedRoute
}

/** A route mounted at a path of a tree, with the routes under it: what the router
 * matches, loads, guards and links. Made by `Route.tree`. */
export interface MountedRoute {
  readonly id: RouteId
  /** The route it mounts. */
  readonly descriptor: AnyRoute
  /** Its whole path, the layouts' above it included. */
  readonly path: string
  readonly params: ParamsSchema | undefined
  readonly search: SearchSchema | undefined
  readonly staleMillis: number
  readonly freshness: FreshnessMode
  readonly commitWhen: CommitWhen
  /** Whether its data and resources are kept in the history entry (`persist: true`). */
  readonly persists: boolean
  readonly placementOf: (error: unknown) => ErrorPlacement
  readonly keyOf: (params: Values, url: URL, search: Values) => string
  readonly tagsOf: (params: Values, data: unknown, search: Values) => ReadonlyArray<string>
  readonly actionsOf: Actions
  readonly resourcesOf: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly children: ReadonlyArray<MountedRoute>
  /** What runs before the branch loads, in order. */
  readonly guards: Guards
  /** The query an address reads its data from, when the route's `load` returns one
   * (`Route.query`): asked of the load without running anything. Null otherwise. */
  readonly prepareKey: (params: Values, url: URL, search: Values) => Effect.Effect<void>
  readonly queryOf: (params: Values, url: URL, search: Values) => Option.Option<AnyRouteQuery>
  /** Its address, from its params and `{ search }`, as `HrefArgs` say. */
  readonly link: (...args: ReadonlyArray<unknown>) => Effect.Effect<string, InvalidRouteParams | InvalidSearch>
  readonly hrefResult: (...args: ReadonlyArray<unknown>) => Result.Result<string, InvalidRouteParams | InvalidSearch | HrefEncoderError>
  readonly [runLoader]: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown>
}

type CacheKeyContext<P, S> = { readonly params: P; readonly url: URL } &
  ([keyof S] extends [never] ? { readonly search?: {} } : { readonly search: S })

export interface DefinedRoute<
  S extends ParamsSchema | undefined,
  Id extends string,
  Data,
  E,
  R,
  Res extends Resources = {},
  Acts extends Actions = {},
  SS extends SearchSchema | undefined = undefined,
  G extends Guards = [],
> extends AnyRoute {
  readonly id: Id
  readonly params: S
  readonly search: SS
  /** Loads the data: the route's loader, or its query's `get`. */
  readonly load: (context: LoadContext<Decoded<S>, DecodedSearch<SS>>) => Effect.Effect<Data, E, R>
  /** The key for this route's data, for synchronous codecs: its query's entry, its own
   * `key`, or else the address it was loaded at. Throws what `cacheKeyResult` says:
   * AsyncQueryKey if the query arguments require asynchronous encoding,
   * InvalidQueryArgs if they are invalid, QueryKeyDefect if their codec died. A view's
   * own is `props.dataKey`, which is also right for a layout with no key. */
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
    /** What the route needs from the app, but what its guards give it and the router's
     * own store (a load's `Query.get` reads it), and what the guards themselves need.
     * Never a `Scope`: the router runs each load, resource, action and guard in one of
     * its own, closed when it ends. Mounted as a layout, what its guards give reaches
     * the routes under it too (`ServicesIn`). */
    readonly services:
      | Exclude<R | ResourceServices<Res> | ActionServices<Acts>, GuardsGive<G> | Store | Scope.Scope>
      | Exclude<GuardsNeed<G>, Scope.Scope>
    /** What reading it needs, its guards, loads and resources, without what only its
     * actions use: what a server that draws it, and runs no action, asks for. */
    readonly reads:
      | Exclude<R | ResourceServices<Res>, GuardsGive<G> | Store | Scope.Scope>
      | Exclude<GuardsNeed<G>, Scope.Scope>
    /** What its guards give the routes under it. */
    readonly gives: GuardsGive<G>
    readonly actions: Acts
    readonly resources: ResourceStates<Res>
  }
}

export type ParamsOf<Rt> = Rt extends { readonly "~types": { readonly params: infer P } } ? P : never
export type SearchOf<Rt> = Rt extends { readonly "~types": { readonly search: infer S } } ? S : never
export type DataOf<Rt> = Rt extends { readonly "~types": { readonly data: infer D } } ? D : never
export type ErrorOf<Rt> = Rt extends { readonly "~types": { readonly error: infer E } } ? E : never
export type ServicesOf<Rt> = Rt extends { readonly "~types": { readonly services: infer R } } ? R : never
/** What reading a route needs (its guards, loads and resources), without what only its
 * actions use. */
export type ReadServicesOf<Rt> = Rt extends { readonly "~types": { readonly reads: infer R } } ? R : never
export type ResourcesOf<Rt> = Rt extends { readonly "~types": { readonly resources: infer X } } ? X : never
/** What a route's guards give the routes under it. */
type GivesOf<Rt> = Rt extends { readonly "~types": { readonly gives: infer G } } ? G : never

const DEFAULT_STALE = Duration.seconds(30)

/** The options of any route, its own types erased: what `define` reads once the
 * overloads have checked them. Its callbacks take what `match` decoded with this
 * route's own schemas, which is what they were typed for. */
interface ErasedSpec {
  readonly id: RouteId
  readonly params?: ParamsSchema
  readonly search?: SearchSchema
  readonly load: (context: LoadContext) => Effect.Effect<unknown, unknown, unknown> | AnyRouteQuery
  readonly key?: (context: { readonly params: Values; readonly search: Values; readonly url: URL }) => string
  readonly actions?: (builder: ActionBuilder<Values, unknown, Values>) => Actions
  readonly tags?: (context: { readonly params: Values; readonly search: Values; readonly data: unknown }) => ReadonlyArray<string>
  readonly resources?: (context: { readonly data: unknown; readonly params: Values; readonly search: Values }) => Resources
  readonly persist?: Persist
  readonly commit?: CommitWhen
  readonly onLoadError?: ErrorPlacement | ((error: unknown) => ErrorPlacement)
  readonly staleTime?: Duration.Input
  readonly freshness?: FreshnessMode
  readonly guards?: Guards
}

/** The `{ search }` an address is asked with, as it comes to the implementation. */
const SearchArgument = Schema.Struct({ search: Schema.optional(Values) })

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
 *   load: ({ params }) => Route.query(ProjectById, { id: params.id }),
 * })
 * ```
 */
function define<
  const S extends ParamsSchema,
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: WithParams<S, Id, Data, E, R, Res, Acts, SS, G>,
): DefinedRoute<S, Id, Data, E, R, Res, Acts, SS, G>
function define<
  const Id extends string,
  Data,
  E = never,
  R = never,
  Res extends Resources = {},
  Acts extends Actions = {},
  const SS extends SearchSchema | undefined = undefined,
  const G extends Guards = [],
>(
  spec: WithoutParams<Id, Data, E, R, Res, Acts, SS, G>,
): DefinedRoute<undefined, Id, Data, E, R, Res, Acts, SS, G>
function define(input: object): unknown {
  // The overloads checked the options against the route's own types; from here on
  // they are read erased (see ErasedSpec).
  const spec = unsafeCoerce<ErasedSpec>(input)
  // What the route leaves unsaid, said once.
  const paramsSchema = Option.fromNullishOr(spec.params)
  const searchSchema = Option.fromNullishOr(spec.search)
  const tags = spec.tags ?? (() => [])
  const resources = spec.resources ?? (() => ({}))
  const actionsOf = (spec.actions ?? (() => ({})))({ action: (action) => action })
  const placementOf = Matching.value(spec.onLoadError ?? "origin").pipe(
    Matching.when(Predicate.isFunction, (decide) => decide),
    Matching.orElse((placement) => () => placement),
  )
  /** The address the route itself matched, as a key. */
  const addressKey = (url: URL) => `${spec.id}:${url.pathname}${url.search}`
  // The entry of which query an address reads, for a route whose data is a query's:
  // asked of its `load`, which only says it, before any load. Asked once per address
  // (its decoded params, which a navigation keeps). An Effect it returns instead is
  // let go unrun: it runs only to load.
  const never = new AbortController().signal
  const asked = new WeakMap<object, Map<string, Option.Option<AnyRouteQuery>>>()
  const queryAt = (params: Values, url: URL, search: Values = {}): Option.Option<AnyRouteQuery> => {
    const byHref = asked.get(params) ?? new Map<string, Option.Option<AnyRouteQuery>>()
    asked.set(params, byHref)
    return Option.getOrElse(Option.fromUndefinedOr(byHref.get(url.href)), () => {
      // A description that throws as it is built says nothing here: run, it is a defect.
      const found = Option.filter(Option.liftThrowable(spec.load)({ params, search, url, signal: never }), isRouteQuery)
      byHref.set(url.href, found)
      return found
    })
  }
  // A match owns its descriptor and encoded key, including effectful argument codecs.
  // None for arguments that name no entry.
  const resolved = new WeakMap<AnyRouteQuery, Option.Option<string>>()
  const keyResolved = (query: AnyRouteQuery) => Option.flatten(Option.fromUndefinedOr(resolved.get(query)))
  const prepareKey = (params: Values, url: URL, search: Values) =>
    Option.match(Option.filter(queryAt(params, url, search), (query) => !resolved.has(query)), {
      onNone: () => Effect.void,
      onSome: (query) => Effect.map(Effect.option(Query.entryKey(query.source.definition, query.args)), (key) => {
        resolved.set(query, key)
      }),
    })
  // A query's loader is its fetcher, handed what a loader is: the router reads it
  // through the store under the entry's key, with the query's timing.
  const fetching = (query: AnyRouteQuery, context: LoadContext) =>
    Effect.gen(function*() {
      // Arguments that name no entry (a check the types could not make) are a bug of
      // the route's: a defect, never a read of another entry.
      yield* Effect.when(
        Effect.orDie(Query.entryKey(query.source.definition, query.args)),
        Effect.sync(() => Option.isNone(keyResolved(query))),
      )
      const fetcher = yield* query.source.fetcher
      return yield* fetcher(query.args, {
        signal: context.signal,
        cache: context.cache ?? "default",
        respond: context.respond ?? (() => undefined),
      })
    })
  const loader = (context: LoadContext): Effect.Effect<unknown, unknown, unknown> =>
    Matching.value(Option.getOrElse(queryAt(context.params, context.url, context.search), () => spec.load(context))).pipe(
      Matching.when(isRouteQuery, (query) => fetching(query, context)),
      Matching.orElse((own) => own),
    )
  /** The key of its data at an address: its query's entry, its own `key`, or else
   * `unkeyed`, the address as the route took it. */
  const keyWith = (unkeyed: (url: URL) => string) => (params: Values, url: URL, search: Values = {}): string =>
    Option.match(queryAt(params, url, search), {
      // Its entry's key, as it was prepared or worked out now; the address, if its
      // arguments name no entry.
      onSome: (query) => Option.getOrElse(
        Option.getOrElse(Option.fromUndefinedOr(resolved.get(query)), () => Option.fromNullOr(Query.keyOf(query.source.definition, query.args))),
        () => addressKey(url),
      ),
      onNone: () => Option.match(Option.fromNullishOr(spec.key), {
        onSome: (key) => key({ params, search, url }),
        onNone: () => unkeyed(url),
      }),
    })
  // As a page: the address it was loaded at.
  const pageKey = keyWith(addressKey)

  const cacheKeyEffect = ({ params, search = {}, url }: { params: Values; search?: Values; url: URL }): Effect.Effect<string, InvalidQueryArgs> =>
    Option.match(queryAt(params, url, search), {
      // Worked out when it runs: what the app's own `key` throws is a defect of it.
      onNone: () => Effect.sync(() => pageKey(params, url, search)),
      onSome: (query) => Option.match(keyResolved(query), {
        onSome: (key) => Effect.succeed(key),
        onNone: () => Query.entryKey(query.source.definition, query.args),
      }),
    })
  const cacheKeyResult = (address: { params: Values; search?: Values; url: URL }): Result.Result<string, CacheKeyError> =>
    synchronousResult(cacheKeyEffect(address), (cause, asynchronous) =>
      Bool.match(asynchronous, {
        onTrue: () => new AsyncQueryKey({ routeId: spec.id }),
        onFalse: () => new QueryKeyDefect({ routeId: spec.id, cause }),
      }))

  /** The query a route's search is, encoded with its schema. */
  const queryWith = Effect.fnUntraced(function*(path: string, schema: SearchSchema, given: Values) {
    const values = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(given).pipe(
      Effect.mapError((error) => new InvalidSearch({ path, ...addressIssues(error, schema.fields) })),
    )
    return new URLSearchParams(Object.entries(values).flatMap(([key, value]) =>
      Option.toArray(Option.map(Option.fromUndefinedOr(value), (said): [string, string] => [key, said]))))
  })

  /** The route at a path of a tree, with the routes under it. */
  const mount = (path: string, children: ReadonlyArray<MountedRoute>): MountedRoute => {
    // Without a key: the address the route itself matched. A layout matches only its
    // prefix, so its pages, and their queries, never change what it is.
    const ownSegments = Bool.match(path === "/", { onTrue: () => 1, onFalse: () => path.split("/").length })
    const unkeyed = Arr.match(children, {
      onEmpty: () => addressKey,
      onNonEmpty: () => (url: URL) => `${spec.id}:${url.pathname.split("/").slice(0, ownSegments).join("/") || "/"}`,
    })
    /** The path with the route's params in it, each encoded as one segment. */
    const pathWith = Effect.fnUntraced(function*(schema: ParamsSchema, given: unknown) {
      const encoded = yield* Schema.encodeUnknownEffect(schema, { errors: "all" })(given ?? {}).pipe(
        Effect.mapError((error) => new InvalidRouteParams({ path, ...addressIssues(error, schema.fields) })),
      )
      const parts = yield* Effect.forEach(path.split("/"), (part) =>
        Option.match(paramName(part), {
          onNone: () => Effect.succeed(part),
          onSome: (key) => Effect.fromOption(segmentOf(encoded[key]), () => new InvalidRouteParams({ path, fields: [key] })),
        }))
      return parts.join("/")
    })
    // `(params, { search })` for a route with params, `({ search })` for one without.
    const searchArgumentAt = Option.match(paramsSchema, { onNone: () => 0, onSome: () => 1 })
    const link = Effect.fnUntraced(function*(...args: ReadonlyArray<unknown>) {
      const address = yield* Option.match(paramsSchema, {
        onNone: () => Effect.succeed(path),
        onSome: (schema) => pathWith(schema, args[0]),
      })
      const given = Option.flatMap(
        Schema.decodeUnknownOption(SearchArgument)(args[searchArgumentAt]),
        (argument) => Option.fromUndefinedOr(argument.search),
      )
      const query = yield* Option.match(Option.all({ schema: searchSchema, given }), {
        onNone: () => Effect.succeed(new URLSearchParams()),
        onSome: ({ given, schema }) => queryWith(path, schema, given),
      })
      return [address, ...Option.toArray(Option.liftPredicate(query.toString(), (text) => text !== ""))].join("?")
    })
    return {
      id: spec.id,
      descriptor: route,
      path,
      params: spec.params,
      search: spec.search,
      staleMillis: Duration.toMillis(spec.staleTime ?? DEFAULT_STALE),
      freshness: spec.freshness ?? "staleTime",
      commitWhen: spec.commit ?? "when-ready",
      // A query's data is kept with its own schema, unless the route names another.
      persists: spec.persist === true,
      prepareKey,
      queryOf: queryAt,
      placementOf,
      tagsOf: (params: Values, data: unknown, search: Values = {}) => tags({ params, search, data }),
      actionsOf,
      keyOf: keyWith(unkeyed),
      resourcesOf: resources,
      children,
      guards: spec.guards ?? [],
      [runLoader]: loader,
      link,
      hrefResult: (...args) => synchronousResult(link(...args), (_, asynchronous) => new HrefEncoderError({ path, asynchronous })),
    }
  }

  const route = {
    ...spec,
    params: spec.params,
    search: spec.search,
    // A query's loader is its `get`: what reads the cache, fetching when it must.
    load: loader,
    cacheKeyResult,
    // The synchronous facade: it throws what the Result says.
    cacheKey: (address: { params: Values; search?: Values; url: URL }) => Result.getOrThrow(cacheKeyResult(address)),
    cacheKeyEffect,
    [mountRoute]: mount,
  }
  return route
}

// The tree ----------------------------------------------------------------------

/** A route at a path: absolute at the top of the tree, relative to its layout under one. */
export interface RouteEntry {
  readonly path: string
  readonly route: AnyRoute
}

/** A layout at a path, holding the routes under it: its `index` at its own path, and
 * its `children` at theirs, relative to it. A layout is not a page by itself. */
export interface LayoutEntry {
  readonly path: string
  readonly layout: AnyRoute
  readonly index?: AnyRoute
  readonly children?: ReadonlyArray<TreeEntry>
}

export type TreeEntry = RouteEntry | LayoutEntry

type EntryRoutes<E> = E extends { readonly route: infer R } ? R
  : E extends { readonly layout: infer L } ?
      | L
      | (E extends { readonly index: infer I } ? I : never)
      | (E extends { readonly children: ReadonlyArray<infer C> } ? EntryRoutes<C> : never)
  : never

/** Every route of a tree's entries, its layouts and the routes under them included. */
export type RoutesOf<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryRoutes<Entries[number]>, AnyRoute>

type EntryLayouts<E> = E extends { readonly layout: infer L } ?
    | L
    | (E extends { readonly children: ReadonlyArray<infer C> } ? EntryLayouts<C> : never)
  : never

/** The routes a tree's entries mount as layouts. */
export type LayoutsIn<Entries extends ReadonlyArray<TreeEntry>> = Extract<EntryLayouts<Entries[number]>, AnyRoute>

/** A route as the tree holds it around others: the router's types read its layouts
 * on screen by this mark (`LayoutsOf`), and nothing else does. Types only. */
export type AsLayout<L extends AnyRoute> = L & { readonly "~layout": true }

type Field<Rt, Kind extends "services" | "reads"> = Kind extends "services" ? ServicesOf<Rt> : ReadServicesOf<Rt>
type EntryNeeds<E, Kind extends "services" | "reads"> = E extends { readonly route: infer R } ? Field<R, Kind>
  : E extends { readonly layout: infer L } ?
      | Field<L, Kind>
      | Exclude<
        | (E extends { readonly index: infer I } ? Field<I, Kind> : never)
        | (E extends { readonly children: ReadonlyArray<infer C> } ? EntryNeeds<C, Kind> : never),
        GivesOf<L>
      >
  : never

/** What the app provides for a tree: what every route of it needs, but what a layout's
 * guards give the routes under it. */
export type ServicesIn<Entries extends ReadonlyArray<TreeEntry>> = EntryNeeds<Entries[number], "services">
/** What reading a tree needs: the same, without what only actions use. */
export type ReadServicesIn<Entries extends ReadonlyArray<TreeEntry>> = EntryNeeds<Entries[number], "reads">

type ParamName<Part extends string> = Part extends `:${infer Key}` ? Key : never
type PathKeys<Path extends string> = Path extends `${infer First}/${infer Rest}` ? ParamName<First> | PathKeys<Rest>
  : ParamName<Path>
/** A path under a prefix: a child's, relative to its layout's. */
type Join<Prefix extends string, Path extends string> = Path extends "" ? Prefix
  : Prefix extends "" ? Path
  : Prefix extends "/" ? `/${Path}`
  : `${Prefix}/${Path}`

/** Unknown when the path's params are the route's; otherwise what says they are not. */
type ParamsAt<Path extends string, Rt> = string extends Path ? unknown
  : [Exclude<PathKeys<Path>, keyof ParamsOf<Rt>> | Exclude<keyof ParamsOf<Rt>, PathKeys<Path>>] extends [never] ? unknown
  : { readonly "the params of its path are not the route's": { readonly path: Path; readonly path_params: PathKeys<Path>; readonly route_params: keyof ParamsOf<Rt> } }

type ValidEntry<E, Prefix extends string> = E extends { readonly path: infer P extends string; readonly route: infer R } ?
  E & { readonly route: R & ParamsAt<Join<Prefix, P>, R> }
  : E extends { readonly path: infer P extends string; readonly layout: infer L } ?
      & E
      & { readonly layout: L & ParamsAt<Join<Prefix, P>, L> }
      & (E extends { readonly index: infer I } ? { readonly index: I & ParamsAt<Join<Prefix, P>, I> } : unknown)
      & (E extends { readonly children: infer C } ? { readonly children: ValidEntries<C, Join<Prefix, P>> } : unknown)
  : E

/** The entries, each route checked against the path it is mounted at, its layouts'
 * included: a param of the path the route's schema does not name, or one it names
 * that the path does not have, does not compile. */
export type ValidEntries<Entries, Prefix extends string = ""> = { readonly [K in keyof Entries]: ValidEntry<Entries[K], Prefix> }

/**
 * The app's routes, each at its path: what the router matches, loads and links. One
 * value for the client and the server, made once. Its types say what each route of
 * it is (`Routes`), what it asks of the app (`Services`) and what reading it does
 * (`Reads`).
 */
export interface RouteTree<Routes extends AnyRoute = AnyRoute, Services = unknown, Reads = unknown, Layouts extends AnyRoute = AnyRoute> {
  readonly _tag: "RouteTree"
  /** The routes at the top of the tree, mounted, the layouts carrying theirs. */
  readonly mounted: ReadonlyArray<MountedRoute>
  /** A route's address in this tree, from its params and `{ search }`. Synchronous,
   * since a view calls it as it draws: it throws what `hrefResult` says, a route this
   * tree does not mount (`RouteNotMounted`) included. */
  readonly href: <R extends Routes>(route: R, ...args: HrefArgs<R>) => string
  /** The same as a Result, for code that is not an Effect and will not throw. */
  readonly hrefResult: <R extends Routes>(route: R, ...args: HrefArgs<R>) => Result.Result<string, HrefError>
  /** The same as an Effect, its failure typed, also for asynchronous codecs. */
  readonly link: <R extends Routes>(route: R, ...args: HrefArgs<R>) => Effect.Effect<string, HrefError>
  /** Where this tree mounts a route, if it does. */
  readonly mountedOf: (route: AnyRoute) => Option.Option<MountedRoute>
  /** Where an address leads in this tree, typed by its routes: nowhere (`NotFound`),
   * to a route whose params or query do not decode (`Invalid`), or to a page with its
   * params and query decoded (`Matched`), under its layouts. Only the routes'
   * schemas run, asynchronous codecs included: no guard, no load, no fetcher, no
   * history, store or session. */
  readonly match: (url: URL) => Effect.Effect<TreeMatch<Routes, Layouts>>
  /** Types only. */
  readonly "~types"?: { readonly routes: Routes; readonly services: Services; readonly reads: Reads; readonly layouts: Layouts }
}

/** A route's params as an address decodes them; any params, for a route typed too wide to tell. */
type AddressParams<R> = [ParamsOf<R>] extends [never] ? Values : ParamsOf<R>
/** A route's query as an address decodes it; any query, for a route typed too wide to tell. */
type AddressSearch<R> = [SearchOf<R>] extends [never] ? Values : SearchOf<R>

/** A route an address goes through, its params and query decoded by its schemas. */
export type LayoutMatch<R> = R extends AnyRoute ? {
    readonly routeId: R["id"]
    readonly route: R
    readonly params: AddressParams<R>
    readonly search: AddressSearch<R>
  }
  : never

/** An address a page of the tree takes, its params and query decoded, under the
 * layouts it goes through (outermost first). Told apart by `routeId`. */
export type Matched<Routes, Layouts> = Routes extends AnyRoute ? LayoutMatch<Routes> & {
    readonly _tag: "Matched"
    readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
  }
  : never

/** An address a route of the tree takes, but whose params or query its schemas do
 * not decode: the first that does not, a layout's or the page's, says why. */
export interface InvalidAddress<Routes extends AnyRoute, Layouts> {
  readonly _tag: "Invalid"
  readonly routeId: Routes["id"]
  readonly route: Routes
  /** The layouts above it whose addresses did decode. */
  readonly layouts: ReadonlyArray<LayoutMatch<Layouts>>
  readonly error: InvalidRouteParams | InvalidSearch
}

/** An address no route of the tree takes. */
export interface UnknownAddress {
  readonly _tag: "NotFound"
}

/** Where an address leads in a tree (`tree.match`): nowhere, to a route whose
 * address does not decode, or to a page with its params and query typed by it. */
export type TreeMatch<Routes extends AnyRoute, Layouts extends AnyRoute> =
  | UnknownAddress
  | InvalidAddress<Routes | Layouts, Layouts>
  | Matched<Routes, Layouts>

/** Every route of a tree, by its types. */
export type RoutesOfTree<T> = T extends RouteTree<infer Routes, infer _S, infer _R, infer _L> ? Routes : never
/** What a tree asks of the app. */
export type ServicesOfTree<T> = T extends RouteTree<infer _Routes, infer S, infer _R, infer _L> ? S : never
/** What reading a tree asks of the app. */
export type ReadServicesOfTree<T> = T extends RouteTree<infer _Routes, infer _S, infer R, infer _L> ? R : never

/** The path of a route under its layout's. */
const joined = (prefix: string, path: string): string =>
  Matching.value({ prefix, path }).pipe(
    Matching.when({ path: "" }, () => prefix),
    Matching.when({ prefix: "" }, () => path),
    Matching.when({ prefix: "/" }, () => `/${path}`),
    Matching.orElse(() => `${prefix}/${path}`),
  )

/** A path's params, by name. */
const paramsOfPath = (path: string): ReadonlyArray<string> => Arr.getSomes(path.split("/").map(paramName))

/** The URLs a page's path claims, whatever its params are named: `/projects/:`. */
const patternOf = (path: string): string =>
  path.split("/").map((part) => Option.match(paramName(part), { onNone: () => part, onSome: () => ":" })).join("/")

/** A route at its whole path, as the tree reads it before mounting it. */
interface Placed {
  readonly route: AnyRoute
  readonly path: string
  /** Whether it is drawn as a page: a route, or a layout's index. */
  readonly page: boolean
}

/** Every route of the entries at its whole path, outermost first. */
const placedIn = (entries: ReadonlyArray<TreeEntry>, prefix: string): ReadonlyArray<Placed> =>
  entries.flatMap((entry): ReadonlyArray<Placed> => {
    const path = joined(prefix, entry.path)
    return Matching.value(entry).pipe(
      Matching.when((given): given is RouteEntry => "route" in given, ({ route }) => [{ route, path, page: true }]),
      Matching.orElse((layout: LayoutEntry) => [
        { route: layout.layout, path, page: false },
        ...Option.toArray(Option.map(Option.fromNullishOr(layout.index), (index): Placed => ({ route: index, path, page: true }))),
        ...placedIn(layout.children ?? [], path),
      ]),
    )
  })

/** The routes of the entries, mounted at their whole paths, the layouts holding theirs. */
const mountedIn = (entries: ReadonlyArray<TreeEntry>, prefix: string): ReadonlyArray<MountedRoute> =>
  entries.map((entry) => {
    const path = joined(prefix, entry.path)
    return Matching.value(entry).pipe(
      Matching.when((given): given is RouteEntry => "route" in given, ({ route }) => route[mountRoute](path, [])),
      Matching.orElse((layout: LayoutEntry) =>
        layout.layout[mountRoute](path, [
          ...Option.toArray(Option.map(Option.fromNullishOr(layout.index), (index) => index[mountRoute](path, []))),
          ...mountedIn(layout.children ?? [], path),
        ])
      ),
    )
  })

/** What is wrong with a tree, if anything: two pages that claim the same URLs, a path
 * whose params are not its route's, a route mounted twice. */
const problemsOf = (placed: ReadonlyArray<Placed>) => {
  const pages = placed.filter((one) => one.page)
  const byPattern = Arr.groupBy(pages, (one) => patternOf(one.path))
  const collisions = Object.values(byPattern).filter((same) => same.length > 1).map((same) => ({
    routeIds: same.map((one) => one.route.id),
    paths: same.map((one) => one.path),
  }))
  const params = placed.flatMap((one) => {
    const named = [...paramsOfPath(one.path)].sort()
    const schema = Object.keys(one.route.params?.fields ?? {}).sort()
    return Bool.match(named.join("/") === schema.join("/"), {
      onTrue: () => [],
      onFalse: () => [{ routeId: one.route.id, path: one.path, pathParams: named, routeParams: schema }],
    })
  })
  const repeated = Arr.dedupe(placed.map((one) => one.route).filter((route, i, all) => all.indexOf(route) !== i).map((route) => route.id))
  return { collisions, params, repeated }
}

/**
 * The app's routes, each at its path, resolved once: the paths each is drawn at, its
 * layouts' included, checked against each route's params; the URLs each page claims,
 * checked against every other's; and the order they are matched in, a static segment
 * before a param. The router matches with it and links with it, on the client and on
 * a server. Paths at the top are absolute; under a layout, relative to it. Throws
 * `InvalidTree` with what is wrong, also of entries the types could not see.
 *
 * ```ts
 * const routes = Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/projects/:id", layout: projectLayout, index: project, children: [{ path: "editar", route: projectEdit }] },
 * ])
 * routes.href(projectEdit, { id })   // /projects/<id>/editar
 * ```
 */
function tree<const Entries extends ReadonlyArray<TreeEntry>>(
  entries: Entries & ValidEntries<Entries>,
): RouteTree<RoutesOf<Entries>, ServicesIn<Entries>, ReadServicesIn<Entries>, LayoutsIn<Entries>>
function tree(entries: ReadonlyArray<TreeEntry>): RouteTree {
  const placed = placedIn(entries, "")
  const problems = problemsOf(placed)
  if (problems.collisions.length + problems.params.length + problems.repeated.length > 0) throw new InvalidTree(problems)
  const mounted = mountedIn(entries, "")
  const byRoute = new Map(flatten(mounted).map((node) => [node.descriptor, node] as const))
  const mountedOf = (route: AnyRoute) => Option.fromUndefinedOr(byRoute.get(route))
  const link = (route: AnyRoute, ...args: ReadonlyArray<unknown>): Effect.Effect<string, HrefError> =>
    Option.match(mountedOf(route), {
      onNone: () => Effect.fail(new RouteNotMounted({ routeId: route.id })),
      onSome: (node) => node.link(...args),
    })
  const hrefResult = (route: AnyRoute, ...args: ReadonlyArray<unknown>): Result.Result<string, HrefError> =>
    Option.match(mountedOf(route), {
      onNone: () => Result.fail(new RouteNotMounted({ routeId: route.id })),
      onSome: (node) => node.hrefResult(...args),
    })
  return {
    _tag: "RouteTree",
    mounted,
    mountedOf,
    link,
    hrefResult,
    match: (url) => addressOf(url, mounted),
    // The router throws here and in `cacheKey`, its two synchronous facades: a view
    // draws a link synchronously, and an address its types allowed that the tree or a
    // schema still refused is a bug of the app's.
    href: (route, ...args) => Result.getOrThrow(hrefResult(route, ...args)),
  }
}

export const Route = { define, tree, query, guard, redirect }

// Matching ------------------------------------------------------------------

/** A route an address leads to: with its address decoded, or with why it does not
 * decode. Told apart by `_tag`, as every kind of thing here is. */
export type Match = DecodedMatch | InvalidMatch

/** A match whose address decoded: what loads. */
export interface DecodedMatch {
  readonly _tag: "Decoded"
  readonly route: MountedRoute
  readonly params: Values
  readonly search: Values
}

/** A match whose address does not decode: nothing of it is known but why. */
export interface InvalidMatch {
  readonly _tag: "Invalid"
  readonly route: MountedRoute
  readonly params: {}
  readonly search: {}
  readonly error: InvalidRouteParams | InvalidSearch
}

export const isDecoded = (match: Match): match is DecodedMatch => match._tag === "Decoded"

/** The name of the param a path's part stands for, if it is one (`:id`). */
const paramName = (part: string): Option.Option<string> =>
  Option.map(Option.liftPredicate(part, (text) => text.startsWith(":")), (text) => text.slice(1))

const decodeSegment = Option.liftThrowable(decodeURIComponent)
const encodeSegment = Option.liftThrowable(encodeURIComponent)

/** A param's value as one segment of a path. None for what cannot be one: nothing,
 * or a segment the browser would resolve away (`.`, `..`). */
const segmentOf = (value: unknown): Option.Option<string> =>
  Option.liftPredicate(value, Predicate.isString).pipe(
    Option.filter((text) => text !== "" && text !== "." && text !== ".."),
    Option.flatMap(encodeSegment),
  )

/** A static segment outranks a param, so `/projects/new` wins over
 * `/projects/:id` whatever order the routes were given in. */
export function rank(routes: ReadonlyArray<MountedRoute>): ReadonlyArray<MountedRoute> {
  const score = (route: MountedRoute) =>
    route.path.split("/").map((part) => Option.match(paramName(part), { onSome: () => "1", onNone: () => "2" })).join("")
  return [...routes].sort((a, b) => score(b).localeCompare(score(a)))
}

/** Empty segments are kept: `/projects//x` is not `/projects/x`. */
function segments(path: string): Array<string> {
  return path.split("/")
}

/** Each part of a route's path is a param, or the address's own segment there. */
const sameParts = (parts: ReadonlyArray<string>, actual: ReadonlyArray<string>) =>
  parts.every((part, i) => part.startsWith(":") || part === actual[i])

/** A page's path is the whole address. */
const isWhole = (parts: ReadonlyArray<string>, actual: ReadonlyArray<string>) =>
  parts.length === actual.length && sameParts(parts, actual)

/** A layout's path is the address's beginning. */
const isPrefix = (parts: ReadonlyArray<string>, actual: ReadonlyArray<string>) =>
  parts.length <= actual.length && sameParts(parts, actual)

interface Selected {
  readonly route: MountedRoute
  readonly parts: ReadonlyArray<string>
}

/** The routes an address goes through: the layouts, outermost first, and the page. */
interface Selection {
  readonly layouts: ReadonlyArray<Selected>
  readonly page: Selected
}

/** How a route takes an address: a page, if its path is the whole of it; a layout,
 * if its path begins it and one of its children takes it. */
const through = (route: MountedRoute, actual: ReadonlyArray<string>): Option.Option<Selection> => {
  const parts = segments(route.path)
  return Arr.match(route.children, {
    onEmpty: () => Option.liftPredicate<Selection>({ layouts: [], page: { route, parts } }, () => isWhole(parts, actual)),
    onNonEmpty: (children) => {
      // A layout at the root is the empty prefix: "/" holds "/c".
      const prefix = Bool.match(route.path === "/", { onTrue: () => [""], onFalse: () => parts })
      return Option.map(
        Option.flatMap(Option.liftPredicate(prefix, (own) => isPrefix(own, actual)), () => chainOf(children, actual)),
        (inner): Selection => ({ layouts: [{ route, parts: prefix }, ...inner.layouts], page: inner.page }),
      )
    },
  })
}

/** The first route, by rank, that takes the address. */
const chainOf = (routes: ReadonlyArray<MountedRoute>, actual: ReadonlyArray<string>): Option.Option<Selection> =>
  Arr.findFirst(rank(routes), (route) => through(route, actual))

/** Whether a route answers for this path, through its layouts if it has any. */
export function selectRoute(routes: ReadonlyArray<MountedRoute>, pathname: string): Option.Option<Selection> {
  return chainOf(routes, segments(pathname))
}

/** Every route of the tree, layouts and children included. */
/** The intents declared more than once on one branch (by a route and by one under
 * it), each with the ids of the routes that declare it, outermost first. */
export function sharedIntents(
  routes: ReadonlyArray<MountedRoute>,
  above: ReadonlyArray<MountedRoute> = [],
): ReadonlyArray<{ readonly intent: string; readonly routeIds: ReadonlyArray<string> }> {
  return routes.flatMap((route) => {
    const own = Object.keys(route.actionsOf).flatMap((intent) =>
      Arr.match(above.filter((layout) => Object.hasOwn(layout.actionsOf, intent)), {
        onEmpty: () => [],
        onNonEmpty: (declaring) => [{ intent, routeIds: [...declaring, route].map((one) => one.id) }],
      }))
    return [...own, ...sharedIntents(route.children, [...above, route])]
  })
}

export function flatten(routes: ReadonlyArray<MountedRoute>): ReadonlyArray<MountedRoute> {
  return routes.flatMap((route) => [route, ...flatten(route.children)])
}

/** A record with no prototype: a key the address gives (`constructor`, say) is only
 * ever one of its own. */
const bare = <A>(entries: Iterable<readonly [string, A]>): Record<string, A> =>
  Object.assign(Object.create(null), Object.fromEntries(entries))

/** The address's raw segments for a route's params. Fails with the names of those
 * that cannot be decoded, or are empty: no schema can say anything of them. */
const rawParams = ({ parts }: Selected, actual: ReadonlyArray<string>): Result.Result<Record<string, string>, ReadonlyArray<string>> => {
  const named = parts.flatMap((part, i) =>
    Option.toArray(Option.map(paramName(part), (key) =>
      // A segment that is not valid percent-encoding is none: decodeURIComponent throws.
      [key, Option.filter(decodeSegment(actual[i] ?? ""), (text) => text !== "")] as const)))
  const malformed = named.filter(([, value]) => Option.isNone(value)).map(([key]) => key)
  const raw = bare(named.flatMap(([key, value]) => Option.toArray(Option.map(value, (text) => [key, text] as const))))
  return Arr.match(malformed, { onEmpty: () => Result.succeed(raw), onNonEmpty: (names) => Result.fail(names) })
}

/** The fields a schema's failure names, or all of them when it names none. */
const addressIssues = (error: Schema.SchemaError, fields: Readonly<Record<string, unknown>>) => {
  const issues = validationIssues(error.issue)
  const keys = [...new Set(issues.map((item) => item.path[0]).filter(Predicate.isString))]
  return { fields: Arr.match(keys, { onEmpty: () => Object.keys(fields), onNonEmpty: (named) => named }), issues }
}

/** The query as a search schema reads it: the first value of each name. */
const rawSearch = (url: URL) => bare([...url.searchParams].reverse())

/** Decodes a route's params and its query with its schemas, which may be
 * asynchronous: the router waits for them before the loader runs. Neither needs
 * services. The first that does not decode is what the match says is invalid.
 * Nothing of the route but its schemas runs: no load is described, no key made. */
const decodeAddress = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match> => {
  const { route } = selected
  const params = Result.match(rawParams(selected, actual), {
    onFailure: (malformed) => Effect.fail(new InvalidRouteParams({ path: route.path, fields: malformed })),
    onSuccess: (raw) => Option.match(Option.fromNullishOr(route.params), {
      onNone: () => Effect.succeed<Values>(raw),
      onSome: (schema) => Effect.mapError(
        Schema.decodeUnknownEffect(schema, { errors: "all" })(raw),
        (error) => new InvalidRouteParams({ path: route.path, ...addressIssues(error, schema.fields) }),
      ),
    }),
  })
  const search = Option.match(Option.fromNullishOr(route.search), {
    onNone: () => Effect.succeed<Values>({}),
    onSome: (schema) => Effect.mapError(
      Schema.decodeUnknownEffect(schema, { errors: "all" })(rawSearch(url)),
      (error) => new InvalidSearch({ path: route.path, ...addressIssues(error, schema.fields) }),
    ),
  })
  return Effect.all({ params, search }).pipe(
    Effect.match({
      onSuccess: ({ params, search }): Match => ({ _tag: "Decoded", route, params, search }),
      onFailure: (error): Match => ({ _tag: "Invalid", route, params: {}, search: {}, error }),
    }),
  )
}

/** The same, for the router: a decoded address also has its data's key made, with
 * its query's codecs, before anything loads. */
const decodeAt = (selected: Selected, actual: ReadonlyArray<string>, url: URL): Effect.Effect<Match> =>
  Effect.tap(decodeAddress(selected, actual, url), (matched) =>
    Option.match(Option.liftPredicate(matched, isDecoded), {
      onNone: () => Effect.void,
      onSome: ({ route, params, search }) => route.prepareKey(params, url, search),
    }))

type Decode = (selected: Selected, actual: ReadonlyArray<string>, url: URL) => Effect.Effect<Match>

export type Chain = { readonly layouts: ReadonlyArray<DecodedMatch>; readonly page: Match }

/** The page an address leads to, with its params decoded. */
export const match = (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Match>> =>
  Effect.map(matchChain(routes, url), Option.map((chain) => chain.page))

/** The page and the layouts around it, each with its own params decoded by `decode`.
 * A layout whose params do not decode is left out: its page says why. */
const chainWith = (decode: Decode) => (routes: ReadonlyArray<MountedRoute>, url: URL): Effect.Effect<Option.Option<Chain>> => {
  const actual = segments(url.pathname)
  return Option.match(chainOf(routes, actual), {
    onNone: () => Effect.succeedNone,
    onSome: (selection) =>
      // A layout whose params do not decode stops the chain there: it is the page that
      // says why, under the layouts above it, and nothing below it loads.
      Effect.reduce(selection.layouts, (): ReadonlyArray<DecodedMatch> => [], (layouts, layout) =>
        Effect.flatMap(decode(layout, actual, url), (decoded) =>
          Option.match(Option.liftPredicate(decoded, isDecoded), {
            onSome: (valid) => Effect.succeed([...layouts, valid]),
            onNone: () => Effect.fail<Chain>({ layouts, page: decoded }),
          }))).pipe(
        Effect.flatMap((layouts) => Effect.map(decode(selection.page, actual, url), (page): Chain => ({ layouts, page }))),
        Effect.catch((stopped) => Effect.succeed(stopped)),
        Effect.asSome,
      ),
  })
}

/** The router's chain: each decoded route has its data's key made. */
export const matchChain = chainWith(decodeAt)

/** The address's chain alone: nothing but the schemas runs. */
const addressChain = chainWith(decodeAddress)

/** A route of the chain, typed by itself, its address decoded. */
const routeAt = ({ route, params, search }: DecodedMatch): LayoutMatch<AnyRoute> => ({
  routeId: route.id,
  route: route.descriptor,
  params,
  search,
})

/** Where an address leads in a tree, told by `tree.match`. */
const addressOf = (url: URL, routes: ReadonlyArray<MountedRoute>): Effect.Effect<TreeMatch<AnyRoute, AnyRoute>> =>
  Effect.map(addressChain(routes, url), (chain) =>
    Option.match(chain, {
      onNone: (): TreeMatch<AnyRoute, AnyRoute> => ({ _tag: "NotFound" }),
      onSome: ({ layouts, page }) =>
        Matching.valueTags(page, {
          Decoded: (decoded): TreeMatch<AnyRoute, AnyRoute> => ({ _tag: "Matched", ...routeAt(decoded), layouts: layouts.map(routeAt) }),
          Invalid: ({ route, error }): TreeMatch<AnyRoute, AnyRoute> => ({
            _tag: "Invalid",
            routeId: route.id,
            route: route.descriptor,
            layouts: layouts.map(routeAt),
            error,
          }),
        }),
    }))
