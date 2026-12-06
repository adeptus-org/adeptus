import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  MutableHashMap,
  MutableRef,
  Option,
  PubSub,
  Ref,
  Result,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import type { Query } from "effect/ui"
import { Store } from "./Store"
import { CacheSource, VersionToken } from "./Store"
import type { CacheRead, Codec, StoreShape } from "./Store"
import { applyPatch } from "./RouteQuery"
import type { AnyRouteQuery } from "./RouteQuery"
import * as Freshness from "./Freshness"
import { unsafeCoerce } from "./coerce"
import {
  ActionDefect,
  ActionFailed,
  InvalidActionInput,
  InvalidRouteParams,
  LoadDefect,
  LoadFailed,
  NavigationAborted,
  RouteNotFound,
  ViewUnavailable,
  InvalidSearch,
  ActionError,
  LoadError,
} from "./errors"
import { CommitMode, Navigation } from "../navigation/Navigation"
import type { Decision, NavigationRequest } from "../navigation/Navigation"
import { Renderer } from "./Renderer"
import type { Cause as ShowCause, Target } from "./Renderer"
import { flatten, FormFields, LinkStatus, match, matchChain, rank, ResourceState, runLoader, selectRoute } from "./Route"

/** A resource's state as the router keeps it: its value and error `unknown`. */
const ResourceData = ResourceState(Schema.Unknown)
import type {
  ActionErrorOf,
  ActionFailureOf,
  ActionResultOf,
  IntentOf,
  AnyRoute,
  FormFields as FormFieldsType,
  DataOf,
  ErrorOf,
  Match,
  ParamsOf,
  ResourcesOf,
  SearchOf,
  ServicesOf,
  RoutesOf,
  VisitTypeOf,
} from "./Route"

// What is on screen ---------------------------------------------------------
//
// Each piece of the router's state is a schema first, its type derived from it.
// A schema of the router's cannot know the app's types (a route's params, data,
// errors): there it holds `unknown`, which is what decoding it from outside gives,
// and the type the app reads is the schema's type with those fields typed by the
// routes (`Typed`).

/** A schema's type with some of its fields typed more closely. */
type Typed<S, T> = Omit<S, keyof T> & T

/** A layout around the page: its data, kept in place while the page under it changes. */
export const LayoutScreen = Schema.Struct({
  routeId: Schema.String,
  /** The store key for its data: a change to it reaches the layout. */
  key: Schema.String,
  params: Schema.Unknown,
  /** Its query, decoded with its own `search` schema. */
  search: Schema.Unknown,
  data: Schema.Unknown,
  /** Its resources, each with its own state, as a page's. */
  resources: Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
  /** Its visit, decoded with its own schema, kept in the entry beside the page's. */
  visit: Schema.Unknown,
})
export type LayoutScreen = typeof LayoutScreen.Type

/** A layout around the page, typed by its route: narrowing on `routeId` gives its
 * own params, query, data, resources and visit. */
export type LayoutScreenOf<R> = R extends AnyRoute ? Typed<LayoutScreen, {
    readonly routeId: R["id"]
    readonly params: ParamsOf<R>
    readonly search: SearchOf<R>
    readonly data: DataOf<R>
    readonly resources: ResourcesOf<R>
    readonly visit: VisitTypeOf<R> | null
  }>
  : never

/** The routes of the tree that are layouts: those with children. */
export type LayoutsOf<Rt> = Rt extends { readonly "~types": { readonly children: infer C } } ? [C] extends [never] ? never : Rt
  : never

/** A layout of the tree on screen: typed by its route, or erased for a router of
 * any routes (`AnyRoute`, which says nothing of its types). */
type LayoutEntry<All> = All extends { readonly "~types": unknown } ? LayoutScreenOf<LayoutsOf<All>> : LayoutScreen

const screen = {
  /** Changes when another screen is drawn, and stays when the same one is updated in place. */
  screenId: Schema.Number,
  href: Schema.String,
}

/** A route's screen while its data loads (an `immediate` commit, a first screen). */
export const LoadingScreen = Schema.TaggedStruct("Loading", {
  ...screen,
  routeId: Schema.String,
  params: Schema.Unknown,
  search: Schema.Unknown,
})

/** A route's screen with its data. */
export const ReadyScreen = Schema.TaggedStruct("Ready", {
  ...screen,
  /** The store key for this screen's data: a change to it reaches the screen. */
  key: Schema.String,
  routeId: Schema.String,
  params: Schema.Unknown,
  /** The query, decoded with the route's `search` schema. */
  search: Schema.Unknown,
  data: Schema.Unknown,
  /** The layouts around the page, outermost first. */
  layouts: Schema.Array(LayoutScreen),
  /** Each resource's own state: they arrive after the screen is drawn. */
  resources: Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
  /** This visit's state, decoded from the history entry with the route's schema. */
  visit: Schema.Unknown,
})

/** A route's screen whose load failed at the destination. */
export const FailedScreen = Schema.TaggedStruct("Failed", {
  ...screen,
  routeId: Schema.String,
  params: Schema.Unknown,
  search: Schema.Unknown,
  error: LoadError,
  /** The layouts that loaded: the error is drawn inside the innermost of them. */
  layouts: Schema.Array(LayoutScreen),
})

/** A route's screen whose address does not decode. */
export const InvalidScreen = Schema.TaggedStruct("Invalid", {
  ...screen,
  routeId: Schema.String,
  error: Schema.Union([InvalidRouteParams, InvalidSearch]),
})

/** An address no route matches. */
export const NotFoundScreen = Schema.TaggedStruct("NotFound", {
  ...screen,
  routeId: Schema.Null,
  error: RouteNotFound,
})

/** Any screen, as a schema: what decodes one from outside, its route's types `unknown`. */
export const Screen = Schema.Union([LoadingScreen, ReadyScreen, FailedScreen, InvalidScreen, NotFoundScreen])

type ScreenOf<Rt, All> = Rt extends AnyRoute ?
    | Typed<typeof LoadingScreen.Type, {
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly search: SearchOf<Rt>
    }>
    | Typed<typeof ReadyScreen.Type, {
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly search: SearchOf<Rt>
      readonly data: DataOf<Rt>
      readonly layouts: ReadonlyArray<LayoutEntry<All>>
      readonly resources: ResourcesOf<Rt>
      readonly visit: VisitTypeOf<Rt> | null
    }>
    | Typed<typeof FailedScreen.Type, {
      readonly routeId: Rt["id"]
      readonly params: ParamsOf<Rt>
      readonly search: SearchOf<Rt>
      readonly error: LoadError<ErrorOf<Rt>>
      readonly layouts: ReadonlyArray<LayoutEntry<All>>
    }>
    | Typed<typeof InvalidScreen.Type, { readonly routeId: Rt["id"] }>
  : never

/** A screen per route: the schema's type, narrowing on `_tag` and `routeId` to the
 * route's own params, data, resources, visit and errors, with no cast. */
export type Screen<Rt extends AnyRoute> = ScreenOf<Rt, Rt> | typeof NotFoundScreen.Type

export const Pending = Schema.Struct({
  href: Schema.String,
  key: Schema.NullOr(Schema.String),
  /** The navigation it belongs to: only that one clears it. */
  id: Schema.optional(Schema.Number),
})
export type Pending = typeof Pending.Type

/** Why a navigation that waited for its data did not happen: its load failed, or
 * the renderer could not get ready to draw it. */
export const OriginError = Schema.Union([LoadError, ViewUnavailable])
/** The schema's type, with the routes' own load errors. */
export type OriginError<E> = LoadError<E> | ViewUnavailable

/** The last navigation that failed at its origin. */
export const LinkFailure = Schema.Struct({ ...Pending.fields, error: OriginError })
export type LinkFailure<E> = Typed<typeof LinkFailure.Type, { readonly error: OriginError<E> }>

/** Where a navigation is, seen from where it started. */
export const OriginPhase = Schema.Literals(["pending", "committing", "failed"])
export type OriginPhase = typeof OriginPhase.Type

/**
 * The navigation under way, as seen from where it started: what a renderer animates
 * on the element that was pressed.
 *
 * - `pending`: its data is loading and the URL has not moved (the precommit).
 * - `committing`: the data is here and the screen is being drawn (the handler).
 * - `failed`: the load failed and the error stays at the origin: the screen never
 *   changed, so the failure is the element's to show.
 *
 * Gone (`null`) once the screen is drawn: it settled. A newer navigation takes its
 * place: it was superseded. `source` is what the navigation layer says started it,
 * opaque here (the element, on the web); null when nothing did (Back, a reload,
 * `router.navigate`).
 */
export const Origin = Schema.Struct({
  id: Schema.Number,
  phase: OriginPhase,
  href: Schema.String,
  key: Schema.NullOr(Schema.String),
  source: Schema.Unknown,
  error: Schema.NullOr(OriginError),
})
export type Origin<E> = Typed<typeof Origin.Type, { readonly error: OriginError<E> | null }>

/** Where the data on screen came from: a cache read's source, or the entry's snapshot. */
export const Source = Schema.Literals([...CacheSource.literals, "persisted"])
export type Source = typeof Source.Type

export const ActionRunStatus = Schema.Literals(["pending", "done", "error"])
export type ActionRunStatus = typeof ActionRunStatus.Type

/** An action of a page: running, or what became of it the last time it ran. */
export const ActionRun = Schema.Struct({
  /** This run: each submission has its own, the later the greater. */
  id: Schema.Number,
  /** The route whose action it is. */
  routeId: Schema.String,
  /** What sent it, as the navigation layer has it (on the web, the button that
   * submitted the form, or the form itself when nothing did): opaque here. Null when
   * code sent it without saying (`submit`, `act`). */
  source: Schema.Unknown,
  intent: Schema.String,
  /** The page it was sent from. */
  href: Schema.String,
  status: ActionRunStatus,
  /** The form's fields, as sent. */
  input: FormFields,
  error: Schema.NullOr(ActionError),
})
/** The schema's type, with the action's own error. */
export type ActionRun<E> = Typed<typeof ActionRun.Type, { readonly error: ActionError<E> | null }>

/** A run of one action of one route, typed by it: narrowing on `routeId` and
 * `intent` gives the error that action fails with. */
export type ActionRunOf<Rt> = Rt extends AnyRoute ? {
    readonly [K in IntentOf<Rt>]: Typed<typeof ActionRun.Type, {
      readonly routeId: Rt["id"]
      readonly intent: K
      readonly error: ActionError<ActionFailureOf<Rt, K>> | null
    }>
  }[IntentOf<Rt>]
  : never

/** The router's state, as a schema: what decodes it from outside (a devtool, a
 * test), the routes' own types `unknown`. */
export const RouterState = Schema.Struct({
  actions: Schema.Record(Schema.String, ActionRun),
  runs: Schema.Array(ActionRun),
  screen: Screen,
  pending: Schema.NullOr(Pending),
  linkFailure: Schema.NullOr(LinkFailure),
  origin: Schema.NullOr(Origin),
  source: Source,
  mode: CommitMode,
})

/** The schema's type, typed by the routes. */
export interface RouterState<Rt extends AnyRoute> extends
  Typed<typeof RouterState.Type, {
    /** The actions sent from each page, by `${pathname}#${intent}`: the latest run of
     * that intent there, whatever sent it. Several run at once. */
    readonly actions: Readonly<Record<string, ActionRun<ActionErrorOf<Rt>>>>
    /** The latest run sent from each source (each button, or form): two buttons of
     * one intent have a state each. A source's second submission takes the place of
     * its first, whose end then says nothing. A settled run goes when another screen is
     * drawn; one sent with no source is not here. */
    readonly runs: ReadonlyArray<ActionRunOf<Rt>>
    readonly screen: Screen<Rt>
    /** The last navigation that failed at its origin, kept until the next one. */
    readonly linkFailure: LinkFailure<ErrorOf<Rt>> | null
    /** The navigation under way from where it started, by its phase. */
    readonly origin: Origin<ErrorOf<Rt>> | null
  }>
{}

/** How a link to an address is doing, for the element that shows it. */
export const LinkState = Schema.Struct({
  href: Schema.String,
  status: LinkStatus.fields.status,
  error: Schema.NullOr(OriginError),
})
export type LinkState<E> = Typed<typeof LinkState.Type, { readonly error: OriginError<E> | null }>

export const Committed = Schema.TaggedStruct("Committed", { href: Schema.String })
export type Committed = typeof Committed.Type

/** The address is not the router's: the browser loads it as a document. */
export const DocumentLoad = Schema.TaggedStruct("DocumentLoad", { href: Schema.String })
export type DocumentLoad = typeof DocumentLoad.Type

export interface RouterOptions<Rt extends AnyRoute> {
  readonly routes: ReadonlyArray<Rt>
  /** Whether a screen's resources start once it is drawn. Defaults to true; a server
   * that renders the first screen leaves them to the client. */
  readonly resources?: boolean
}

export interface Router<Rt extends AnyRoute> {
  readonly mode: CommitMode
  readonly routes: ReadonlyArray<Rt>
  readonly state: SubscriptionRef.SubscriptionRef<RouterState<Rt>>
  readonly changes: Stream.Stream<RouterState<Rt>>
  /** The state now, for a renderer that has to draw inside the commit. */
  readonly snapshot: () => RouterState<Rt>
  /** Called synchronously on every change: a view transition and the scroll
   * restoration need the document drawn before the commit ends. */
  readonly subscribe: (listener: (state: RouterState<Rt>) => void) => () => void
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "push" | "replace" },
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | OriginError<ErrorOf<Rt>>>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  readonly link: (state: RouterState<Rt>, href: string, key?: string) => LinkState<ErrorOf<Rt>>
  /** Writes this visit's state into the current history entry, encoded with the
   * route's `visit` schema. Does nothing unless that route's screen is on display. */
  readonly setVisit: <R extends Rt>(route: R, visit: VisitTypeOf<R>) => Effect.Effect<void>
  /** Runs the action a form would: what a posted `<form>` does, for code and tests.
   * Fails with the action's typed error; the URL and the history stay as they are. */
  readonly submit: (
    href: string,
    formData: FormData,
    /** What sent it, for its state among `runs`: a button, say. */
    source?: unknown,
  ) => Effect.Effect<unknown, ActionError<ActionErrorOf<Rt>> | RouteNotFound>
  /** The latest run sent from a source, in a state: what that button shows. */
  readonly actionOf: (state: RouterState<Rt>, source: unknown) => ActionRunOf<Rt> | null
  /** The same, now. */
  readonly actionState: (source: unknown) => Effect.Effect<ActionRunOf<Rt> | null>
  /** Calls `listener` now and whenever the latest run of a source changes. */
  readonly onAction: (source: unknown, listener: (run: ActionRunOf<Rt> | null) => void) => () => void
  /** Runs one action of a route, by its name, at an address of that route: typed by
   * the action, what it gives and what it fails with. `fields` are the form's,
   * which its `input` schema decodes. Fails with `RouteNotFound` when the address is
   * not the route's. */
  readonly act: <R extends Rt, K extends IntentOf<R>>(
    route: R,
    intent: K,
    href: string,
    fields?: Readonly<Record<string, string>>,
  ) => Effect.Effect<ActionResultOf<R, K>, ActionError<ActionFailureOf<R, K>> | RouteNotFound>
  /** The store the router reads through: the current value of each thing,
   * shared by every route. A value written here reaches every screen showing it. */
  readonly store: StoreShape
  /** Done once the document's first screen is drawn (Ready, Failed, NotFound or
   * Invalid; a Loading one of an `immediate` commit counts too): what a server waits
   * for before it renders. */
  readonly firstScreen: Effect.Effect<void>
  /** Runs an effect for the screen on display: it is interrupted when another takes its place. */
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
}

// The router keeps its state as its schemas have it, the routes' own types erased:
// the state handed out (snapshot, subscribe, state) is the same value, read typed by
// the routes, which is the one place it is told it is.
type State = typeof RouterState.Type
type ScreenData = typeof Screen.Type
type ReadyData = typeof ReadyScreen.Type
type ActionRunData = typeof ActionRun.Type
type LoadErrorData = typeof LoadError.Type
type OriginErrorData = typeof OriginError.Type
type ActionErrorData = typeof ActionError.Type

const STATE_KEY = "effect-router"

const address = (url: URL) => url.pathname + url.search + url.hash
const dataKeyOf = (found: Match, url: URL) => found.route.keyOf(found.params, url, found.search)
const resourceKeyOf = (dataKey: string, name: string) => `${dataKey}#${name}`

/** What the router keeps in a history entry, under its own key. The entry's state
 * outlives the page and any code may write it: it is decoded as it is read. Each
 * value in it is encoded with its own route's schema, and decoded with it in turn. */
const Snapshot = Schema.Struct({ version: VersionToken, value: Schema.Unknown })
const OwnState = Schema.Struct({
  visit: Schema.optional(Schema.Unknown),
  /** The visits of the layouts around the page, by route id. */
  layoutVisits: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  /** The loader's data: a snapshot of its cache key at `version`. */
  data: Schema.optional(Schema.Struct({ href: Schema.String, key: Schema.String, ...Snapshot.fields })),
  resources: Schema.optional(Schema.Record(Schema.String, Snapshot)),
})
type OwnState = typeof OwnState.Type
const EntryState = Schema.Struct({ [STATE_KEY]: OwnState })

const ownState = (entryState: unknown): OwnState =>
  Option.match(Schema.decodeUnknownOption(EntryState)(entryState), {
    onNone: () => ({}),
    onSome: (state) => state[STATE_KEY],
  })

const storedVisit = (entryState: unknown): unknown => ownState(entryState).visit

type Found = Match & { invalid: null }

export const make = <Rt extends AnyRoute>(
  options: RouterOptions<Rt>,
  // The routes given and every one under them: their screens, and the services every
  // loader, resource and action of the whole tree needs.
): Effect.Effect<Router<RoutesOf<Rt>>, never, Navigation | Store | Scope.Scope | ServicesOf<RoutesOf<Rt>>> =>
  Effect.gen(function*() {
    const backend = yield* Navigation
    const store = yield* Store
    const scope = yield* Scope.Scope
    const services = yield* Effect.context<ServicesOf<RoutesOf<Rt>>>()
    const routes = rank(options.routes)
    // Every route, layouts and children included, to find one by its id.
    const allRoutes = flatten(options.routes)
    // What `router.navigate` waits for, by the token it sends with its navigation.
    const tokens = MutableHashMap.empty<string, Deferred.Deferred<Committed, NavigationAborted | OriginErrorData>>()
    const tokenCount = MutableRef.make(0)
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    // Runs what the browser or the DOM starts (a dropped request, a view transition's
    // update) in this scope, and ends with it.
    const fork = yield* FiberSet.makeRuntime<never>()
    const renderer = yield* Renderer
    /** What the renderer needs to draw a screen, got ready before it is committed. */
    const prepare = (target: Target): Effect.Effect<void, ViewUnavailable> =>
      renderer.prepare
        ? Effect.suspend(() => renderer.prepare!(target)).pipe(
          Effect.withSpan("Router.prepare", { attributes: { routeIds: target.routeIds.join(" "), state: target.state } }),
        )
        : Effect.void
    // Called synchronously on each change: a view transition's update must find the
    // document drawn when it returns, which a Stream's subscriber, a fiber, cannot do.
    const drawers = new Set<(state: State) => void>()
    const screens = MutableRef.make(0)
    const nextScreen = () => MutableRef.incrementAndGet(screens)

    const initialUrl = backend.currentUrl()
    const initialMatch = yield* match(routes, initialUrl)
    // The router's state: one SubscriptionRef, the only place it is kept.
    const ref = yield* SubscriptionRef.make<State>({
      screen: initialScreen(initialUrl, initialMatch),
      pending: null,
      linkFailure: null,
      origin: null,
      actions: {},
      runs: [],
      source: "network",
      mode: backend.mode,
    })
    const now = () => SubscriptionRef.getUnsafe(ref)

    function initialScreen(url: URL, found: Match | null): ScreenData {
      if (!found) return notFound(url)
      if (found.invalid) return invalid(url, found)
      return loading(url, found)
    }

    function loading(url: URL, found: Found): ScreenData {
      const id = nextScreen()
      return { _tag: "Loading", screenId: id, href: address(url), routeId: found.route.id, params: found.params, search: found.search }
    }

    function notFound(url: URL): ScreenData {
      const href = address(url)
      return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
    }

    function invalid(url: URL, found: Match & { invalid: InvalidRouteParams | InvalidSearch }): ScreenData {
      return {
        _tag: "Invalid",
        screenId: nextScreen(),
        href: address(url),
        routeId: found.route.id,
        error: found.invalid,
      }
    }

    const publish = Effect.fnUntraced(function*(patch: Partial<State>) {
        const next = yield* SubscriptionRef.updateAndGet(ref, (state) => ({ ...state, ...patch }))
        for (const drawer of drawers) drawer(next)
        if (patch.screen) yield* followQueries
      })

    /** Changes the screen on display in place, if it is still the one given. */
    const updateScreen = Effect.fn("Router.updateScreen")(function*(
      screenId: number,
      change: (screen: ReadyData) => Partial<ReadyData>,
    ) {
      const screen = now().screen
      if (screen.screenId !== screenId || screen._tag !== "Ready") return
      yield* publish({ screen: { ...screen, ...change(screen) } })
    })

    /** Tells `router.navigate` how its navigation went, by the token it sent. */
    const settle = Effect.fn("Router.settle")(function*(
      token: string | undefined,
      outcome: Result.Result<Committed, NavigationAborted | OriginErrorData>,
    ) {
      const deferred = token ? Option.getOrUndefined(MutableHashMap.get(tokens, token)) : undefined
      if (!deferred) return
      yield* Result.isSuccess(outcome) ? Deferred.succeed(deferred, outcome.success) : Deferred.fail(deferred, outcome.failure)
    })

    // The cache -------------------------------------------------------------

    const asLoadError = (routeId: string) => (cause: Cause.Cause<unknown>) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
      const failure = Cause.findError(cause)
      return Effect.fail<LoadErrorData>(
        Result.isSuccess(failure)
          ? new LoadFailed({ routeId, error: failure.success })
          : new LoadDefect({ routeId, cause }),
      )
    }

    /** Reads a key through the store, with the loader's services and an abort
     * signal for it, and its failures as the route's typed load errors. */
    const readKey = (
      key: string,
      staleMillis: number,
      routeId: string,
      load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, ServicesOf<Rt>>,
      force: boolean,
      schema: Codec | undefined,
      freshness?: () => Freshness.Freshness | undefined,
      tags?: (data: unknown) => ReadonlyArray<string>,
    ) =>
      store.read(key, {
        staleMillis,
        force,
        schema,
        freshness,
        tags,
        load: Effect.suspend(() => {
          const controller = new AbortController()
          return load(controller.signal).pipe(
            Effect.onInterrupt(() => Effect.sync(() => controller.abort())),
          )
        }).pipe(Effect.provide(services)),
      }).pipe(Effect.catchCause(asLoadError(routeId)))

    const read = (found: Found, url: URL, formData: FormData | null, force: boolean, schema?: Codec): Effect.Effect<CacheRead, LoadErrorData> => {
      if (found.route.querySource) return readQuery(found, url, force)
      // What the response said of its timing, for a route that goes by HTTP.
      let said: Freshness.Freshness | undefined
      const http = found.route.freshness === "http"
      const key = dataKeyOf(found, url)
      // A load of data memory has held is a revalidation: the browser's HTTP cache is
      // asked to check with the server, not to answer with its own copy.
      const mode: RequestCache = force || store.knows(key) ? "no-cache" : "default"
      return readKey(
        dataKeyOf(found, url),
        found.route.staleMillis,
        found.route.id,
        (signal) =>
          found.route[runLoader]({
            params: found.params,
            search: found.search,
            url,
            signal,
            formData,
            cache: mode,
            respond: (response) => {
              if (http) said = Freshness.fromHeaders(response instanceof Headers ? response : response.headers)
            },
          }),
        force,
        schema ?? found.route.persistSpec?.data,
        http ? () => said : undefined,
        // What the data answers to besides its key, for an action's `invalidates`.
        (data) => found.route.tagsOf(found.params, data, found.search),
      ).pipe(Effect.withSpan("Router.load", { attributes: { route: found.route.id, key, force } }))
    }


    // Queries ----------------------------------------------------------------
    //
    // A route that reads a query (`Route.query`) has its data in the query's cache, and
    // nowhere else: the router asks it with `get`, which says what is fresh and shares
    // one fetch among every reader, and follows its entry with `changes` while the
    // screen shows it. What the router keeps of it is only what it lays over it: an
    // action's optimistic change, and the snapshot a history entry kept, drawn until
    // the cache has the entry.

    /** The entries of queries the router has read, by key: the query and its arguments. */
    const queryTargets = new Map<string, { readonly query: AnyRouteQuery; readonly args: unknown }>()
    /** The last value each entry's server answered with, as `get` or `changes` gave it. */
    const served = new Map<string, unknown>()
    /** What a history entry kept of an entry the cache does not hold: drawn until it does. */
    const keptQueries = new Map<string, unknown>()
    /** The order things were heard in: a held change goes once an answer came after it. */
    const heardCount = MutableRef.make(0)
    const heardAt = new Map<string, number>()
    interface QueryPatch {
      readonly id: number
      readonly patch: Query.Patch
      /** When the action ended well: from then on it waits for the server's answer. */
      heldAt: number | null
    }
    // Provisional: effect/ui keeps a patch only inside a Command's run, so the router
    // lays its own (see NOTES.md, Query de effect/ui). A public `beginRun` would replace this.
    /** An action's changes over an entry, shown over the value it had when the first
     * began: while one runs, an answer the server gives (which may already carry the
     * change) is held back, so nothing counts twice. */
    const overlays = new Map<string, { readonly base: unknown; readonly patches: Array<QueryPatch> }>()

    const targetOf = (found: Found, url: URL) => {
      const key = dataKeyOf(found, url)
      const known = queryTargets.get(key)
      if (known) return { key, ...known }
      const query = found.route.querySource!
      const target = { query, args: query.args({ params: found.params, search: found.search, url }) }
      queryTargets.set(key, target)
      return { key, ...target }
    }

    /** The value to show of an entry: its server's, with the changes still laid over it. */
    const overlaid = (key: string, server: unknown) => {
      const overlay = overlays.get(key)
      const target = queryTargets.get(key)
      if (!overlay || !target) return server
      return overlay.patches.reduce(
        (value, { patch }) => applyPatch(target.query.source, target.args, patch, value),
        overlay.base,
      )
    }

    /** A change nothing runs any more is let go once the server answered after it. */
    const settleOverlay = (key: string) => {
      const overlay = overlays.get(key)
      if (!overlay || overlay.patches.some((patch) => patch.heldAt === null)) return
      const last = heardAt.get(key) ?? 0
      if (overlay.patches.every((patch) => patch.heldAt! < last)) overlays.delete(key)
    }

    /** The server's answer for an entry, from `get` or `changes`. */
    const heard = (key: string, value: unknown) => {
      served.set(key, value)
      keptQueries.delete(key)
      heardAt.set(key, MutableRef.incrementAndGet(heardCount))
      settleOverlay(key)
    }

    const readQuery = (found: Found, url: URL, force: boolean): Effect.Effect<CacheRead, LoadErrorData> => {
      const { args, key, query } = targetOf(found, url)
      const source = query.source
      return Effect.gen(function*() {
        const before = yield* source.peek(args)
        // What the entry kept, while the cache holds nothing: drawn, and loaded behind it.
        if (!force && before._tag === "Initial" && keptQueries.has(key)) {
          return { data: overlaid(key, keptQueries.get(key)), source: "stored" as const, keep: true }
        }
        if (force) yield* source.invalidate(args)
        const data = yield* source.get(args)
        const after = yield* source.peek(args)
        const cached = !force && before._tag === "Success" && after._tag === "Success" && before.timestamp === after.timestamp
        yield* hear(key, data)
        return { data: overlaid(key, data), source: cached ? "cache" as const : "network" as const, keep: true }
      }).pipe(
        Effect.provide(services),
        Effect.catchCause(asLoadError(found.route.id)),
        Effect.withSpan("Router.query", { attributes: { route: found.route.id, key, force } }),
      )
    }

    /** A value of an entry's server, from `get` or `changes`: what is new reaches every
     * part of the screen that shows the entry, in place. One heard already says nothing. */
    const hear = (key: string, value: unknown) =>
      Effect.suspend(() => {
        if (served.get(key) === value) return Effect.void
        heard(key, value)
        return Effect.andThen(deliver(key, overlaid(key, value)), followed(key))
      })

    /** Whether a query's cache holds the entry of an address (hydrated from the
     * server's render, say), or the history entry kept it. */
    const queryHolds = (found: Found, url: URL) => {
      if (!found.route.querySource) return Effect.succeed(false)
      return keptQueries.has(targetOf(found, url).key) ? Effect.succeed(true) : queryCached(found, url)
    }
    /** Whether the query's cache holds a value for the address's entry. */
    const queryCached = (found: Found, url: URL) => {
      const { args, query } = targetOf(found, url)
      const peeked: Effect.Effect<{ readonly _tag: string }, never, ServicesOf<Rt>> = query.source.peek(args)
      return Effect.map(Effect.provide(peeked, services), (result) => result._tag === "Success")
    }

    /** Follows an entry while the screen shows it: what its server says reaches the
     * screen in place. Watched, a stale entry is fetched, and an invalidated one at once. */
    const followQuery = (key: string, target: { readonly query: AnyRouteQuery; readonly args: unknown }) => {
      // The query's services are the route's, among the router's.
      const changes: Stream.Stream<{ readonly _tag: string; readonly value?: unknown; readonly waiting: boolean }, never, ServicesOf<Rt>> =
        target.query.source.changes(target.args)
      return Stream.runForEach(changes, (result) =>
        // The value heard already (by `get`, as the screen was read) says nothing new.
        result._tag === "Success" && !result.waiting ? hear(key, result.value) : Effect.void).pipe(
          Effect.provide(services),
          Effect.ignoreCause,
        )
    }

    /** What the server said of the page's entry: the screen's data comes from the
     * network now, and the history entry keeps it. */
    const followed = (key: string) =>
      Effect.suspend(() => {
        const screen = now().screen
        if (screen._tag !== "Ready" || screen.key !== key) return Effect.void
        const route = allRoutes.find((candidate) => candidate.id === screen.routeId)
        return Effect.andThen(
          route ? persistData(route, screen.href, key, screen.data) : Effect.void,
          now().source === "network" ? Effect.void : publish({ source: "network" }),
        )
      })

    const following = new Map<string, Fiber.Fiber<void> | null>()
    /** The entries the screen shows are followed; the rest are let go. */
    const followQueries: Effect.Effect<void> = Effect.suspend(() => {
      const screen = now().screen
      const wanted = new Set(layoutsOf(screen).map((layout) => layout.key))
      if (screen._tag === "Ready") wanted.add(screen.key)
      const stop: Array<Fiber.Fiber<void>> = []
      for (const [key, fiber] of following) {
        if (wanted.has(key)) continue
        following.delete(key)
        if (fiber) stop.push(fiber)
      }
      const start = [...wanted].filter((key) => queryTargets.has(key) && !following.has(key))
      for (const key of start) following.set(key, null)
      return Effect.andThen(
        Effect.forEach(stop, (fiber) => Effect.forkIn(Fiber.interrupt(fiber), scope), { discard: true }),
        Effect.forEach(start, (key) =>
          Effect.flatMap(Effect.forkIn(followQuery(key, queryTargets.get(key)!), scope), (fiber) =>
            Effect.sync(() => {
              if (following.get(key) === null) following.set(key, fiber)
              else fiber.interruptUnsafe()
            })), { discard: true }),
      )
    })

    /** An action's change, over an entry the router has heard: shown at once. */
    const patchQuery = (key: string, id: number, change: (data: unknown) => unknown) =>
      Effect.suspend(() => {
        const target = queryTargets.get(key)
        if (!target || !served.has(key)) return Effect.succeed(false)
        const overlay = overlays.get(key) ?? { base: served.get(key), patches: [] }
        overlay.patches.push({ id, patch: target.query.source.patch(target.args, change), heldAt: null })
        overlays.set(key, overlay)
        return Effect.as(deliver(key, overlaid(key, served.get(key))), true)
      })
    /** Taken back: it failed, or was interrupted. */
    const unpatchQuery = (key: string, id: number) =>
      Effect.suspend(() => {
        const overlay = overlays.get(key)
        if (!overlay) return Effect.void
        overlay.patches.splice(overlay.patches.findIndex((patch) => patch.id === id), 1)
        if (overlay.patches.length === 0) overlays.delete(key)
        else settleOverlay(key)
        return deliver(key, overlaid(key, served.get(key)))
      })
    /** Made: it stays until the server answers after it, which the action's refresh asks for. */
    const keepQuery = (key: string, id: number) =>
      Effect.suspend(() => {
        const patch = overlays.get(key)?.patches.find((candidate) => candidate.id === id)
        if (patch) patch.heldAt = MutableRef.incrementAndGet(heardCount)
        // A new version: a snapshot of the entry taken before the change is no longer current.
        return store.touch([key])
      })

    // Resources -------------------------------------------------------------

    /** The screen of a route whose data is here. Resources the cache holds are
     * Ready at once, so Back finds them as they were; the rest are Loading. */
    const readyScreen = Effect.fn("Router.readyScreen")(function*(
      found: Found,
      url: URL,
      data: unknown,
      visit: unknown,
      layouts: ReadonlyArray<LayoutScreen> = [],
      // False for a no-store response: nothing of it goes to the history entry.
      keep = true,
    ) {
        const key = dataKeyOf(found, url)
        const effects = found.route.resourcesOf({ data, params: found.params, search: found.search })
        const resources: Record<string, typeof ResourceData.Type> = {}
        const toLoad: Array<{ name: string; force: boolean }> = []
        for (const name of Object.keys(effects)) {
          const held = store.peek(resourceKeyOf(key, name), found.route.staleMillis)
          resources[name] = held ? { _tag: "Ready", value: held.data } : { _tag: "Loading" }
          if (!held || held.stale) toLoad.push({ name, force: held !== null })
        }
        const screen: ReadyData = {
          _tag: "Ready",
          screenId: nextScreen(),
          key,
          href: address(url),
          routeId: found.route.id,
          params: found.params,
          search: found.search,
          data,
          layouts,
          resources,
          visit,
        }
        // Started once the screen is drawn, for that screen only: another screen
        // interrupts the waiting, never the load, whose result stays in the cache.
        const href = address(url)
        const persistHeld = !keep ? Effect.void : Effect.andThen(
          persistData(found.route, href, key, data),
          Effect.forEach(
            Object.entries(resources),
            ([name, state]) => state._tag === "Ready" ? persistResource(found.route, href, key, name, state.value) : Effect.void,
            { discard: true },
          ),
        )
        const load = options.resources === false ? Effect.void : Effect.forEach(
          toLoad,
          ({ force, name }) =>
            FiberSet.run(screenFibers, loadResource(found, url, screen.screenId, name, effects[name]!, force)),
          { discard: true },
        )
        return { screen, start: Effect.andThen(persistHeld, load) }
      })

    /** Loads one resource of a screen, and tells the screen. What came from memory or
     * the store, not the network, is loaded again behind it. */
    const loadResource = Effect.fn("Router.loadResource")(function*(
      found: Found,
      url: URL,
      screenId: number,
      name: string,
      effect: Effect.Effect<unknown, unknown, ServicesOf<Rt>>,
      force: boolean,
    ): Effect.fn.Return<void> {
        const href = address(url)
        const key = dataKeyOf(found, url)
        const result = yield* Effect.result(readKey(
          resourceKeyOf(key, name),
          found.route.staleMillis,
          found.route.id,
          () => effect,
          force,
          found.route.persistSpec?.resources?.[name],
        ))
        if (Result.isSuccess(result) && result.success.keep) yield* persistResource(found.route, href, key, name, result.success.data)
        yield* updateScreen(screenId, (shown) => ({
          resources: {
            ...shown.resources,
            [name]: Result.isSuccess(result)
              ? { _tag: "Ready", value: result.success.data }
              : { _tag: "Failed", error: result.failure },
          },
        }))
        if (Result.isSuccess(result) && result.success.source !== "network" && !force) {
          yield* loadResource(found, url, screenId, name, effect, true)
        }
      })

    /** Loads one resource of a layout. Its value reaches the layout through the cache's
     * change; a failure is told to it here. */
    const loadLayoutResource = Effect.fn("Router.loadLayoutResource")(function*(
      layout: Found,
      url: URL,
      name: string,
      effect: Effect.Effect<unknown, unknown, ServicesOf<Rt>>,
      force: boolean,
    ): Effect.fn.Return<void> {
        const key = resourceKeyOf(dataKeyOf(layout, url), name)
        const result = yield* Effect.result(readKey(key, layout.route.staleMillis, layout.route.id, () => effect, force, undefined))
        if (Result.isSuccess(result)) {
          yield* updateLayout(dataKeyOf(layout, url), (shown) => ({
            resources: { ...shown.resources, [name]: { _tag: "Ready", value: result.success.data } },
          }))
          if (result.success.source !== "network" && !force) yield* loadLayoutResource(layout, url, name, effect, true)
          return
        }
        yield* updateLayout(dataKeyOf(layout, url), (shown) => ({
          resources: { ...shown.resources, [name]: { _tag: "Failed", error: result.failure } },
        }))
      })

    /** Changes the layout on display under a key, in place. */
    const updateLayout = Effect.fn("Router.updateLayout")(function*(
      key: string,
      change: (layout: LayoutScreen) => Partial<LayoutScreen>,
    ) {
      const screen = now().screen
      // Only a page with its data, or its failure, is drawn inside layouts.
      if (screen._tag !== "Ready" && screen._tag !== "Failed") return
      if (!screen.layouts.some((layout) => layout.key === key)) return
      const next = screen.layouts.map((layout) => layout.key === key ? { ...layout, ...change(layout) } : layout)
      yield* publish({ screen: { ...screen, layouts: next } })
    })

    /** Loads again every resource of the screen on display, behind what it shows. */
    const refreshResources = Effect.fn("Router.refreshResources")(function*() {
      const screen = now().screen
      if (screen._tag !== "Ready") return
      const url = new URL(screen.href, backend.currentUrl())
      const found = yield* match(routes, url)
      if (!found || found.invalid) return
      const effects = found.route.resourcesOf({ data: screen.data, params: found.params, search: found.search })
      yield* Effect.forEach(
        Object.entries(effects),
        ([name, effect]) => FiberSet.run(screenFibers, loadResource(found, url, screen.screenId, name, effect, true)),
        { discard: true },
      )
    })

    /** Loads a screen's data again behind it, in the router's scope. */
    const revalidate = (found: Found, url: URL, screenId: number) =>
      read(found, url, null, true).pipe(
        Effect.tap(({ data, keep }) => keep ? persistData(found.route, address(url), dataKeyOf(found, url), data) : Effect.void),
        Effect.flatMap(({ data }) =>
          Effect.andThen(
            updateScreen(screenId, () => ({ data })),
            Effect.suspend(() => now().screen.screenId === screenId ? publish({ source: "network" }) : Effect.void),
          )
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      )

    // Visit -----------------------------------------------------------------

    // The app's schemas (a visit's, what a route persists) may be asynchronous: they
    // are run as Effects. One that fails is a value that is not there.
    const decoded = (schema: Codec, raw: unknown) => Effect.option(Schema.decodeUnknownEffect(schema)(raw))
    const encoded = (schema: Codec, value: unknown) => Effect.option(Schema.encodeUnknownEffect(schema)(value))

    const decodeVisit = (schema: Codec | undefined, raw: unknown) =>
      !schema || raw === undefined ? Effect.succeed(null) : Effect.map(decoded(schema, raw), Option.getOrNull)

    // Persist ---------------------------------------------------------------

    /** Merges into the router's part of the current entry's state, if that entry
     * is still the one at `href`. */
    const writeOwn = (href: string, patch: (own: OwnState) => OwnState) => {
      if (address(backend.currentUrl()) !== href) return
      const entry = backend.currentState()
      const base = typeof entry === "object" && entry !== null ? entry : {}
      backend.setState({ ...base, [STATE_KEY]: patch(ownState(entry)) })
    }

    // Each snapshot carries the version its key had when it was taken: one taken
    // before a later change is told apart, and dropped, when the entry is read.
    const persistData = Effect.fn("Router.persistData")(function*(route: AnyRoute, href: string, key: string, data: unknown) {
        const schema = route.persistSpec?.data
        if (!schema) return
        // Never a value with a change the server has not made yet.
        if (overlays.get(key)?.patches.some((patch) => patch.heldAt === null)) return
        const value = yield* encoded(schema, data)
        if (Option.isNone(value)) return
        const version = yield* store.version(key)
        writeOwn(href, (own) => ({ ...own, data: { href, key, version, value: value.value } }))
      })

    const persistResource = Effect.fn("Router.persistResource")(function*(route: AnyRoute, href: string, key: string, name: string, value: unknown) {
        const schema = route.persistSpec?.resources?.[name]
        if (!schema) return
        const written = yield* encoded(schema, value)
        if (Option.isNone(written)) return
        const version = yield* store.version(resourceKeyOf(key, name))
        writeOwn(href, (own) => ({ ...own, resources: { ...own.resources, [name]: { version, value: written.value } } }))
      })

    /** The data an entry kept for this address, if it decodes and nothing has been
     * written to its key since the snapshot was taken. */
    const keptData = Effect.fn("Router.keptData")(function*(found: Found, url: URL, entryState: unknown) {
        const spec = found.route.persistSpec
        const kept = ownState(entryState).data
        const key = dataKeyOf(found, url)
        if (!spec?.data || !kept || kept.href !== address(url) || kept.key !== key) return null
        if (!(yield* store.isCurrent(key, kept.version))) return null
        const data = yield* decoded(spec.data!, kept.value)
        return Option.isSome(data) ? { key, version: kept.version, data: data.value } : null
      })

    /** Puts what the entry holds into the cache as already stale, so it is drawn at
     * once and loaded again behind it. Only where memory has nothing, and only what
     * is not older than what has been written since. */
    const seedFromEntry = Effect.fn("Router.seedFromEntry")(function*(found: Found, url: URL, entryState: unknown) {
        const kept = yield* keptData(found, url, entryState)
        if (!kept) return false
        if (found.route.querySource) {
          // Drawn until the query's cache has the entry, which it then fetches. A cache
          // that has it (hydrated from a server's render) wins: it is the network's.
          if (yield* queryCached(found, url)) return false
          keptQueries.set(kept.key, kept.data)
        } else if (!(yield* store.seed(kept.key, kept.data, kept.version))) return false
        const own = ownState(entryState)
        for (const [name, schema] of Object.entries(found.route.persistSpec?.resources ?? {})) {
          const raw = own.resources?.[name]
          if (!schema || raw === undefined) continue
          const value = yield* decoded(schema, raw.value)
          if (Option.isSome(value)) yield* store.seed(resourceKeyOf(kept.key, name), value.value, raw.version)
        }
        return true
      })

    // Drawing ---------------------------------------------------------------

    const layoutsOf = (screen: ScreenData): ReadonlyArray<LayoutScreen> =>
      screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts : []

    /** Hands the next screen to the renderer, which shows it (in a view transition,
     * say) and publishes it with `apply`. The patch is worked out again as it is
     * published: a view transition publishes a frame or more later, and what another
     * navigation set meanwhile (its pending) must stand. */
    const show = Effect.fn("Router.show")(function*(
      cause: ShowCause,
      makePatch: () => Partial<State>,
      drawnByBrowser = false,
      source: unknown = null,
      /** Whether this screen may still be published, asked as it is. */
      mine: () => boolean = () => true,
    ) {
      const to = makePatch().screen ?? now().screen
      yield* renderer.show(
        { cause, from: now().screen, to, drawnByBrowser, source },
        Effect.suspend(() => mine() ? publish(makePatch()) : Effect.void),
      )
    })

    /** Draws a navigation's screen. Its `publish` comes after awaits (the screen's
     * fibers interrupted, the renderer's transition), during which a newer
     * navigation may have taken the screen: then it publishes nothing, and says so. */
    const draw = Effect.fn("Router.draw")(function*(makePatch: () => Partial<State>, request: NavigationRequest, id: number) {
      yield* FiberSet.clear(screenFibers)
      let published = false
      yield* show(request.initial ? "first" : "navigation", makePatch, request.drawnByBrowser, request.source ?? null, () => {
        published = Ref.getUnsafe(shown) === id
        return published
      })
      return published
    })

    // A navigation ----------------------------------------------------------

    // Navigations in the order they started. One that started earlier than the last
    // to take the screen never takes it after: a slow first load among them.
    const started = MutableRef.make(0)
    const shown = yield* Ref.make(0)

    /** A navigation that will never be drawn lets go of its pending and its origin. */
    const release = (id: number) =>
      Effect.suspend(() =>
        now().pending?.id === id || now().origin?.id === id
          ? publish({
            pending: now().pending?.id === id ? null : now().pending,
            origin: now().origin?.id === id ? null : now().origin,
          })
          : Effect.void
      )

    // Navigations under way, from their decision until they are drawn, abandoned
    // or given up: the router's own included, the first screen not.
    const undrawn = MutableRef.make(0)
    /** Counts a navigation under way until `done` is called, once. */
    const underWay = () => {
      MutableRef.incrementAndGet(undrawn)
      let over = false
      return Effect.sync(() => {
        if (over) return
        over = true
        MutableRef.decrementAndGet(undrawn)
      })
    }
    /** A decision, counted as under way until what it decided is drawn or abandoned. */
    const counted = (decision: Effect.Effect<Decision>): Effect.Effect<Decision> =>
      Effect.suspend(() => {
        const done = underWay()
        return decision.pipe(
          Effect.map((decided): Decision =>
            decided._tag === "Commit"
              ? {
                _tag: "Commit",
                render: Effect.ensuring(decided.render, done),
                abandon: Effect.andThen(done, decided.abandon ?? Effect.void),
              }
              : decided
          ),
          Effect.tap((decided) => decided._tag === "Cancel" ? done : Effect.void),
          Effect.onInterrupt(() => done),
        )
      })

    /** The address in the URL bar without its fragment, as screens are told apart. */
    const urlPath = () => {
      const url = backend.currentUrl()
      return url.pathname + url.search
    }
    const pathOf = (href: string) => href.split("#")[0]!

    /**
     * Once nothing is being decided, the screen is the one of the address in the URL
     * bar. A navigation that ends without drawing (interrupted, cancelled at its
     * origin, never committed) usually leaves both where they were; but Back, Forward
     * and a reload move the URL before they decide, and one of them stopped (Esc, a
     * link that then fails at its origin) left the URL without its screen. The router
     * then draws the URL's screen itself, as Back would have, numbered as the newest:
     * a navigation started after it still comes after it.
     */
    const resync: Effect.Effect<void> = Effect.suspend(() => {
      if (MutableRef.get(undrawn) > 0 || pathOf(now().screen.href) === urlPath()) return Effect.void
      const id = MutableRef.incrementAndGet(started)
      return counted(decideAs({
        url: backend.currentUrl(),
        kind: "traverse",
        deferred: false,
        formData: null,
        info: {},
        key: null,
        entryState: backend.currentState(),
        drawnByBrowser: false,
      }, id)).pipe(Effect.flatMap((decided) => decided._tag === "Commit" ? decided.render : Effect.void))
    }).pipe(Effect.withSpan("Router.resync"))
    const resyncLater = Effect.suspend(() => Effect.forkIn(Effect.andThen(Effect.yieldNow, resync), scope)).pipe(Effect.asVoid)

    const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
      Effect.suspend(() => {
        const id = MutableRef.incrementAndGet(started)
        return counted(decideAs(request, id)).pipe(
          Effect.onInterrupt(() => Effect.andThen(release(id), resyncLater)),
          Effect.tap((decided) => decided._tag === "Cancel" ? resyncLater : Effect.void),
        )
      })

    const decideAs = Effect.fn("Router.decideAs")(function*(request: NavigationRequest, id: number): Effect.fn.Return<Decision> {
        const { url } = request
        const href = address(url)
        const token = request.info.token
        const chain = yield* matchChain(routes, url)
        const found = chain?.page ?? null

        const commit = (patch: Partial<State>, after?: Effect.Effect<unknown>): Decision => ({
          _tag: "Commit",
          render: Effect.gen(function*() {
            const newer = yield* Ref.modify(shown, (last) => id < last ? [true, last] as const : [false, id] as const)
            if (newer) {
              yield* release(id)
              yield* settle(token, Result.fail(new NavigationAborted({ href })))
              return
            }
            if (now().origin?.id === id) yield* publish({ origin: { ...now().origin!, phase: "committing" } })
            const drawn = yield* draw(() => ({
              linkFailure: null,
              source: "network",
              runs: keepPendingRuns(),
              ...patch,
              pending: ((pending) => pending && pending.id !== id ? pending : null)(now().pending),
              // Drawn: it settled. A newer one under way stays.
              origin: ((origin) => origin && origin.id !== id ? origin : null)(now().origin),
            }), request, id)
            if (!drawn) {
              // A newer navigation took the screen while this one was being drawn.
              yield* release(id)
              yield* settle(token, Result.fail(new NavigationAborted({ href })))
              return
            }
            yield* settle(token, Result.succeed({ _tag: "Committed", href }))
            if (after) yield* after
          }),
          // The browser never commits it (aborted once its precommit handler had
          // resolved): its render never runs, and it is told here instead.
          abandon: Effect.gen(function*() {
            yield* release(id)
            yield* settle(token, Result.fail(new NavigationAborted({ href })))
            yield* resyncLater
          }),
        })

        if (!found) return commit({ screen: notFound(url) })
        if (found.invalid) {
          // Drawn by the route's error view: its code is got ready first, as any screen's.
          yield* Effect.ignore(prepare({ routeIds: [found.route.id], state: "error" }))
          return commit({ screen: invalid(url, found) })
        }

        const route = found.route
        // A visit kept with data that something newer has replaced may point at what is
        // no longer there (a row since deleted): it goes with its data.
        const keptOwn = ownState(request.entryState).data
        const visitCurrent = !keptOwn || (yield* store.isCurrent(keptOwn.key, keptOwn.version))
        const visit = (request.kind === "traverse" || request.kind === "reload") && visitCurrent
          ? yield* decodeVisit(route.visitSchema, storedVisit(request.entryState))
          : null
        // Back, Forward, a reload and the first screen of a document can draw what the
        // entry kept, and load it again behind it.
        const fromEntry = !request.deferred && (yield* seedFromEntry(found, url, request.entryState))
        // A route that persists: a reload draws what is held (memory, store or entry)
        // and loads behind it, instead of waiting for the network.
        const swr = !request.deferred && route.persistSpec !== undefined && (route.querySource
          ? yield* queryHolds(found, url)
          : yield* store.holds(dataKeyOf(found, url), route.persistSpec.data))
        const force = (request.kind === "reload" && !swr) || request.formData !== null
        const failed = (
          error: LoadErrorData,
          at: Match = found,
          layouts: ReadonlyArray<LayoutScreen> = [],
        ): ScreenData =>
          ({ _tag: "Failed", screenId: nextScreen(), href, routeId: at.route.id, params: at.params, search: at.search, error, layouts })

        // The page and its layouts load together, never one after another. Layouts
        // that share the page's key share its one load, through the cache. A form posts
        // to the page; its layouts only read, and hear the page's write. A failure is
        // drawn at its own level: inside the layouts that loaded.
        const layouts = chain?.layouts ?? []
        // The views of the screen it leads to get ready beside its data; the commit
        // waits for both. A failure drawn at the destination needs the error's view.
        const readyIds = [...layouts.map((layout) => layout.route.id), route.id]
        const prepareError = (at: Match, held: ReadonlyArray<LayoutScreen>) =>
          Effect.ignore(prepare({ routeIds: [...held.map((layout) => layout.routeId), at.route.id], state: "error" }))
        const loadChain = Effect.fn("Router.loadChain")(function*(pageForce: boolean) {
            const [layoutResults, loaded] = yield* Effect.all([
              Effect.forEach(
                layouts,
                // A layout under the page's own key reads it as the page does: from the store too.
                (layout) =>
                  Effect.result(read(
                    layout,
                    url,
                    null,
                    request.kind === "reload" && !swr,
                    dataKeyOf(layout, url) === dataKeyOf(found, url) ? found.route.persistSpec?.data : undefined,
                  )),
                { concurrency: "unbounded" },
              ),
              Effect.result(read(found, url, request.formData, pageForce)),
            ], { concurrency: "unbounded" })
            const brokenAt = layoutResults.findIndex(Result.isFailure)
            const held: Array<LayoutScreen> = []
            for (const [i, result] of layoutResults.entries()) {
              if (Result.isFailure(result) || (brokenAt >= 0 && i >= brokenAt)) break
              const layout = layouts[i]!
              const layoutKey = dataKeyOf(layout, url)
              const effects = layout.route.resourcesOf({ data: result.success.data, params: layout.params, search: layout.search })
              const resources: Record<string, ResourceState<unknown, unknown>> = {}
              for (const [name, effect] of Object.entries(effects)) {
                const kept = store.peek(resourceKeyOf(layoutKey, name), layout.route.staleMillis)
                resources[name] = kept ? { _tag: "Ready", value: kept.data } : { _tag: "Loading" }
                // Loaded in the cache's own time: it outlives the page, and its value
                // reaches the layout through the cache's change.
                if ((!kept || kept.stale) && options.resources !== false) yield* Effect.forkIn(loadLayoutResource(layout, url, name, effect, kept !== null), scope)
              }
              const raw = ownState(request.entryState).layoutVisits?.[layout.route.id]
              held.push({
                routeId: layout.route.id,
                key: layoutKey,
                params: layout.params,
                search: layout.search,
                data: result.success.data,
                resources,
                visit: request.kind === "traverse" || request.kind === "reload"
                  ? yield* decodeVisit(layout.route.visitSchema, raw)
                  : null,
              })
              // Loaded again behind it when stale; the cache's change reaches the layout. A
              // query's entry is loaded again by the screen that follows it.
              const source = result.success.source
              if ((source === "stale-cache" || source === "stored") && !layout.route.querySource) {
                yield* Effect.forkIn(Effect.ignore(read(layouts[i]!, url, null, true)), scope)
              }
            }
            const failure = brokenAt >= 0
              ? { at: layouts[brokenAt]!, result: layoutResults[brokenAt]! }
              : Result.isFailure(loaded)
              ? { at: found, result: loaded }
              : null
            return { layoutResults, loaded, held, failure }
          })

        // An immediate commit moves the URL now and loads in place, unless the
        // cache already has the data. Back, Forward and reload always wait. It loads
        // what a deferred one would: its layouts and its page, side by side.
        if (
          route.commitWhen === "immediate" && request.deferred && !force &&
          !store.peek(dataKeyOf(found, url), route.staleMillis)
        ) {
          const shown = loading(url, found)
          // Nothing is waited for: what the renderer does not have yet, it draws as it can.
          yield* Effect.forkIn(Effect.ignore(prepare({ routeIds: [route.id], state: "loading" })), scope)
          const loadInPlace = Effect.gen(function*() {
            const [{ failure, held, loaded }] = yield* Effect.all([
              loadChain(false),
              Effect.ignore(prepare({ routeIds: readyIds, state: "ready" })),
            ], { concurrency: "unbounded" })
            if (now().screen.screenId !== shown.screenId) return
            if (failure && Result.isFailure(failure.result)) {
              yield* prepareError(failure.at, held)
              if (now().screen.screenId !== shown.screenId) return
              return yield* publish({ screen: failed(failure.result.failure, failure.at, held) })
            }
            if (Result.isFailure(loaded)) return
            const ready = yield* readyScreen(found, url, loaded.success.data, visit, held, loaded.success.keep)
            // The loading view goes, and the focus it held with it: the renderer moves it to the page.
            yield* show("arrived", () => ({ screen: ready.screen, source: loaded.success.source }))
            yield* ready.start
          })
          return commit({ screen: shown }, FiberSet.run(screenFibers, loadInPlace))
        }

        yield* publish({
          pending: { href, key: request.key, id },
          linkFailure: null,
          // A newer navigation supersedes the one under way, and whatever failed before.
          origin: { id, phase: "pending", href, key: request.key, source: request.source ?? null, error: null },
        })
        // Kept at the origin: the URL does not move, and the link says why.
        const failAtOrigin = Effect.fn("Router.failAtOrigin")(function*(error: OriginErrorData) {
            yield* publish({
              pending: now().pending?.id === id ? null : now().pending,
              linkFailure: { href, key: request.key, error },
              origin: now().origin?.id === id ? { ...now().origin!, phase: "failed", error } : now().origin,
            })
            yield* settle(token, Result.fail(error))
            return { _tag: "Cancel" } as const
          })
        const preparing = yield* Effect.forkChild(prepare({ routeIds: readyIds, state: "ready" }))
        // A navigation that can still be held cannot commit without its views: if they
        // fail first, it fails at its origin then, without waiting for its data, whose
        // load goes on into the store. Whichever fails first is the one told.
        const viewFailed = Fiber.join(preparing).pipe(
          Effect.matchEffect({ onFailure: (error) => Effect.succeed(error), onSuccess: () => Effect.never }),
        )
        const first = request.deferred
          ? yield* Effect.raceFirst(Effect.map(loadChain(force), Result.succeed), Effect.map(viewFailed, Result.fail))
          : Result.succeed(yield* loadChain(force))
        if (Result.isFailure(first)) return yield* failAtOrigin(first.failure)
        const { failure, held, layoutResults, loaded } = first.success
        if (failure && Result.isFailure(failure.result)) {
          const error = failure.result.failure
          const placement = error._tag === "LoadFailed" ? failure.at.route.placementOf(error.error) : "destination"
          if (request.deferred && placement === "origin") return yield* failAtOrigin(error)
          yield* prepareError(failure.at, held)
          return commit({ screen: failed(error, failure.at, held) })
        }
        if (Result.isFailure(loaded)) return { _tag: "Cancel" } as const
        // The data is here, and in the store: a retry finds it while it is fresh. A
        // navigation that can still be held does not move without its views; one that
        // cannot (Back, a reload) is drawn with what the renderer has.
        const prepared = yield* Effect.result(Fiber.join(preparing))
        if (Result.isFailure(prepared) && request.deferred) return yield* failAtOrigin(prepared.failure)

        const { data } = loaded.success
        // A layout under the same key may have been the read that found it in the
        // store; the page then says where its data came from, not that memory had it.
        const pageKey = dataKeyOf(found, url)
        const storedByLayout = layoutResults.some((result, i) =>
          Result.isSuccess(result) && result.success.source === "stored" && dataKeyOf(layouts[i]!, url) === pageKey
        )
        const source = fromEntry
          ? "persisted" as const
          : storedByLayout && loaded.success.source === "stale-cache"
          ? "stored" as const
          : loaded.success.source
        const again = source === "stale-cache" || source === "persisted" || source === "stored" ||
          (request.kind === "reload" && source === "cache")
        const ready = yield* readyScreen(found, url, data, visit, held, loaded.success.keep)
        return commit(
          { screen: ready.screen, source },
          // A query's entry is loaded again by the screen that follows it, not here.
          Effect.andThen(ready.start, again && !route.querySource ? revalidate(found, url, ready.screen.screenId) : Effect.void),
        )
      })

    // A key written anywhere (a load, a revalidation, a change the app made) reaches
    // the screen that shows it, in place.
    const onChange = Effect.fn("Router.onChange")(function*(key: string) {
      const held = store.peek(key, Infinity)
      if (held) yield* deliver(key, held.data)
    })
    /** A key's value, from the store or a query's entry, to every part of the screen showing it. */
    const deliver = Effect.fn("Router.deliver")(function*(key: string, data: unknown) {
      const screen = now().screen
      const held = { data }
      // A layout showing the key changes in place, whatever the page under it is.
      const layouts = layoutsOf(screen)
      // Shown already as it is (a query's entry heard by `get`, then by `changes`): nothing to draw.
      const pageShows = screen._tag === "Ready" && screen.key === key
      if (
        (pageShows || layouts.some((layout) => layout.key === key)) &&
        (!pageShows || (screen._tag === "Ready" && screen.data === data)) &&
        layouts.every((layout) => layout.key !== key || layout.data === data)
      ) return
      const ofLayout = layouts.find((layout) => key.startsWith(`${layout.key}#`))
      if (ofLayout) {
        const name = key.slice(ofLayout.key.length + 1)
        yield* updateLayout(ofLayout.key, (shown) => ({
          resources: { ...shown.resources, [name]: { _tag: "Ready", value: held.data } },
        }))
        if (screen._tag === "Ready" && key.startsWith(`${screen.key}#`)) yield* onPage(key, held.data)
        return
      }
      if ((screen._tag === "Ready" || screen._tag === "Failed") && layouts.some((layout) => layout.key === key)) {
        const next = layouts.map((layout) => layout.key === key ? { ...layout, data: held.data } : layout)
        yield* publish({ screen: { ...screen, layouts: next } })
        if (screen._tag === "Ready" && (key === screen.key || key.startsWith(`${screen.key}#`))) yield* onPage(key, held.data)
        return
      }
      yield* onPage(key, held.data)
    })
    /** A key written that the page on display shows: its data, or one of its resources. */
    const onPage = Effect.fn("Router.onPage")(function*(key: string, data: unknown) {
      const screen = now().screen
      if (screen._tag !== "Ready") return
      if (key === screen.key) return yield* updateScreen(screen.screenId, () => ({ data }))
      if (!key.startsWith(`${screen.key}#`)) return
      const name = key.slice(screen.key.length + 1)
      yield* updateScreen(screen.screenId, (shown) => ({
        resources: { ...shown.resources, [name]: { _tag: "Ready", value: data } },
      }))
    })
    const changes = yield* store.changes
    yield* Effect.forkIn(Effect.forever(Effect.flatMap(PubSub.take(changes), onChange)), scope)

    // Actions -----------------------------------------------------------------

    const mutations = yield* Ref.make(0)
    const actionFibers = yield* FiberSet.make<unknown, unknown>()
    const runAction_ = yield* FiberSet.runtime(actionFibers)<never>()

    /** Whether a route of the address's chain has an action of this name: what the
     * browser's form is claimed by, before any params are decoded. */
    const hasAction = (url: URL, intent: string) => {
      const chain = selectRoute(routes, url.pathname)
      return chain !== null && [chain.page, ...chain.layouts].some(({ route }) => intent in route.actionsOf)
    }

    /** The route of the chain that has an action of this name, the page first, with
     * its params decoded. */
    const actionAt = Effect.fnUntraced(function*(url: URL, intent: string) {
      const chain = yield* matchChain(routes, url)
      const page = chain?.page
      if (!chain || !page || page.invalid !== null) return null
      for (const at of [page, ...[...chain.layouts].reverse()]) {
        const action = at.route.actionsOf[intent]
        if (action) return { at, action }
      }
      return null
    })

    const setRun = (id: string, run: ActionRunData) => publish({ actions: { ...now().actions, [id]: run } })

    /** Loads again what is on screen, behind what it shows: after a change, so the
     * page and its layouts show what the server now has, even where nothing named it. */
    const refreshScreen = Effect.fn("Router.refreshScreen")(function*() {
      const url = backend.currentUrl()
      const chain = yield* matchChain(routes, url)
      const page = chain?.page
      if (!chain || !page || page.invalid !== null) return
      // One read per key: a layout and its page under one key share it.
      const byKey = new Map<string, Found>()
      for (const at of [...chain.layouts, page]) byKey.set(dataKeyOf(at, url), at)
      yield* Effect.forEach(
        byKey.values(),
        (at) =>
          read(at, url, null, true).pipe(
            // The entry's snapshot follows, so a reload draws what the server said.
            Effect.tap(({ data, keep }) => keep ? persistData(at.route, address(url), dataKeyOf(at, url), data) : Effect.void),
            Effect.ignore,
          ),
        { concurrency: "unbounded", discard: true },
      )
      yield* refreshResources()
    })

    // The runs that may still be told, of each intent on each page (by its runId)
    // and of each source: the latest one not interrupted is the one shown. An older
    // one settling never speaks for a newer one still running; a newer one
    // interrupted gives the word back to the one before it. A run that settles lets
    // go of those before it, which nothing can bring back any more.
    type Told = Map<number, ActionRunData>
    const byIntent = new Map<string, Told>()
    const bySource = new Map<unknown, Told>()
    const latestOf = (runs: Told | undefined): ActionRunData | null => {
      let latest: ActionRunData | null = null
      for (const run of runs?.values() ?? []) if (!latest || run.id > latest.id) latest = run
      return latest
    }
    const tellIn = <K>(groups: Map<K, Told>, group: K, run: ActionRunData) => {
      const runs = groups.get(group) ?? new Map<number, ActionRunData>()
      runs.set(run.id, run)
      if (run.status !== "pending") for (const id of runs.keys()) if (id < run.id) runs.delete(id)
      groups.set(group, runs)
      return latestOf(runs)
    }
    const untellIn = <K>(groups: Map<K, Told>, group: K, id: number) => {
      const runs = groups.get(group)
      runs?.delete(id)
      if (runs?.size === 0) groups.delete(group)
      return latestOf(runs)
    }

    /** What the buttons of the screen left said goes with it; what still runs stays. */
    const keepPendingRuns = () => {
      for (const [source, runs] of bySource) {
        for (const [id, run] of runs) if (run.status !== "pending") runs.delete(id)
        if (runs.size === 0) bySource.delete(source)
      }
      return now().runs.filter((run) => run.status === "pending")
    }

    /** The summary of an intent on a page: its latest run that may be told, or none. */
    const showIntent = (runId: string, run: ActionRunData | null) => {
      if (run) return setRun(runId, { ...run, source: null })
      if (!(runId in now().actions)) return Effect.void
      const { [runId]: _, ...rest } = now().actions
      return publish({ actions: rest })
    }
    /** A source's run in `runs`: its latest that may be told, or none. */
    // A run is stored as the schema has it; the state reads it typed by the routes.
    const showSource = Effect.fn("Router.showSource")(function*(source: unknown, run: ActionRunData | null) {
      const runs: ReadonlyArray<ActionRun<unknown>> = now().runs
      const at = runs.findIndex((other) => other.source === source)
      if (run === null) {
        if (at >= 0) yield* publish({ runs: runs.filter((_, i) => i !== at) })
        return
      }
      if (at >= 0 && runs[at] === run) return
      yield* publish({ runs: at >= 0 ? runs.map((other, i) => i === at ? run : other) : [...runs, run] })
    })

    const runAction = Effect.fn("Router.runAction")(function*(
      url: URL,
      intent: string,
      formData: FormData,
      of?: AnyRoute,
      source: unknown = null,
    ) {
        const found = yield* actionAt(url, intent)
        // Asked of one route: the address has to be that route's, or one under it.
        if (!found || (of !== undefined && found.at.route !== of)) return yield* new RouteNotFound({ href: address(url) })
        const { action, at } = found
        const href = address(url)
        // By path: a form posts to its page's path, whatever query the page was opened with.
        const runId = `${url.pathname}#${intent}`
        const id = yield* Ref.updateAndGet(mutations, (n) => n + 1)
        // The form's text fields, but the intent: what the action's own schema decodes.
        const fields: FormFieldsType = Schema.decodeUnknownSync(FormFields)(
          Object.fromEntries([...formData].filter(([name, value]) => name !== "intent" && typeof value === "string")),
        )
        const say = (status: ActionRunData["status"], error: ActionErrorData | null) => {
          const run: ActionRunData = { id, routeId: at.route.id, source, intent, href, status, input: fields, error }
          return Effect.andThen(
            // The page's summary of the intent holds no element: only `runs` does, and
            // lets it go with its screen.
            Effect.suspend(() => showIntent(runId, tellIn(byIntent, runId, run))),
            Effect.suspend(() => source === null || source === undefined ? Effect.void : showSource(source, tellIn(bySource, source, run))),
          )
        }
        const fail = (error: ActionErrorData) => Effect.andThen(say("error", error), Effect.fail(error))
        const key = dataKeyOf(at, url)
        // A route that reads a query lays the change over its entry; any other, over the store's key.
        const query = at.route.querySource !== undefined
        if (query) targetOf(at, url)
        // The optimistic change, once it is shown: what an interruption takes back.
        let patched = false
        // An interrupted action is no failure of the app's: this run's change is taken
        // back, and it is no longer pending, as if it had never been sent. It covers the
        // whole life of the run from its pending on, its input's decoding included.
        const forget = Effect.gen(function*() {
          if (patched) yield* (query ? unpatchQuery(key, id) : store.unpatch(key, id))
          if (source !== null && source !== undefined) yield* showSource(source, untellIn(bySource, source, id))
          yield* showIntent(runId, untellIn(byIntent, runId, id))
        })

        const sent = Effect.gen(function*() {
          yield* say("pending", null)
          // The action's schema may be asynchronous, and needs no services.
          const input = action.input
            ? yield* Schema.decodeUnknownEffect(action.input)(fields).pipe(
              Effect.catch((error) => fail(new InvalidActionInput({ intent, issue: error.message }))),
            )
            : fields

          // Shown at once, on every screen with this key, and taken back alone if it fails
          // or is interrupted. Only over a value memory holds: a relative change applied
          // to a value not loaded yet could count twice once the load brings it.
          if (action.optimistic) {
            const change = (data: unknown) => action.optimistic!({ input, data })
            patched = query ? yield* patchQuery(key, id, change) : yield* store.patch(key, id, change)
          }
          // The action's own effect, with what it needs: the services of the routes.
          const made: Effect.Effect<unknown, unknown, ServicesOf<Rt>> = Effect.suspend(() =>
            action.run({ input, params: at.params, search: at.search, formData })
          )
          const exit = yield* Effect.exit(made.pipe(Effect.provide(services)))

          if (exit._tag === "Failure") {
            // Interrupted from within (the action's own effect stopped itself): the same.
            if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt
            if (patched) {
              patched = false
              yield* (query ? unpatchQuery(key, id) : store.unpatch(key, id))
            }
            const failure = Cause.findError(exit.cause)
            return yield* fail(
              Result.isSuccess(failure)
                ? new ActionFailed({ intent, error: failure.success })
                : new ActionDefect({ intent, cause: exit.cause }),
            )
          }

          // Made: the change becomes part of the value, so nothing flickers back. What it
          // made old (named keys and tags) loads again before it is drawn next; what is
          // on screen loads again now, behind it, as the safety net for what nobody named.
          if (patched) {
            patched = false
            yield* (query ? keepQuery(key, id) : store.keep(key, id))
          } else if (query) yield* store.touch([key])
          const named = action.invalidates?.({ input, params: at.params, search: at.search, result: exit.value }) ?? []
          const shownNow = now().screen
          const onScreen = new Set(layoutsOf(shownNow).map((layout) => layout.key))
          if (shownNow._tag === "Ready") onScreen.add(shownNow.key)
          yield* store.expire(named.filter((name) => !onScreen.has(name)))
          // A name that is a query's entry is invalidated in its cache: its policy, not the store's.
          yield* Effect.forEach(named, (name) => {
            const target = queryTargets.get(name)
            if (!target) return Effect.void
            const invalidate: Effect.Effect<void, never, ServicesOf<Rt>> = target.query.source.invalidate(target.args)
            return Effect.provide(invalidate, services)
          }, { discard: true })
          yield* say("done", null)
          yield* Effect.forkIn(refreshScreen(), scope)
          return exit.value
        })
        return yield* sent.pipe(Effect.onInterrupt(() => forget))
      })

    yield* backend.listen({
      acts: (url, formData, _key, source) => {
        const intent = formData.get("intent")
        if (typeof intent !== "string" || !hasAction(url, intent)) return false
        // Several at once, and none stops a navigation or another action.
        runAction_(Effect.ignore(runAction(url, intent, formData, undefined, source ?? null)))
        return true
      },
      claims: (url) => url.origin === initialUrl.origin && selectRoute(routes, url.pathname) !== null,
      decide,
      dropped: (request) => {
        const token = request.info.token
        if (token) fork(settle(token, Result.fail(new NavigationAborted({ href: address(request.url) }))))
      },
    })

    // The first screen of the document. With data its entry kept (a reload, a
    // traversal into a fresh document) that is drawn at once and loaded again
    // behind it, so the router waits for it here: nothing reaches the network.
    // With nothing kept (an address typed or followed from elsewhere) the router
    // starts on the Loading screen, which an outlet draws as the route's
    // loadingView, and the data replaces it when it comes.
    // Numbered now, before anything else can start: whatever comes after it is newer.
    const firstId = MutableRef.incrementAndGet(started)
    const firstDrawn = yield* Deferred.make<void>()

    const first = decideAs({
      url: initialUrl,
      kind: backend.activation(),
      deferred: false,
      formData: null,
      info: {},
      key: null,
      entryState: backend.currentState(),
      drawnByBrowser: false,
      initial: true,
    }, firstId).pipe(
      Effect.flatMap((decided) => decided._tag === "Commit" ? decided.render : Effect.void),
      Effect.ensuring(Deferred.done(firstDrawn, Exit.void)),
    )
    const firstFound = yield* match(routes, initialUrl)
    // Kept: in the entry, or in the store's storage (a reload over sessionStorage
    // or localStorage). Either is drawn without the network, so it is waited for.
    const kept = firstFound !== null && firstFound.invalid === null && (
      (yield* keptData(firstFound, initialUrl, backend.currentState())) !== null ||
      // A query's entry the cache holds already (hydrated from the server's render).
      (yield* queryHolds(firstFound, initialUrl)) ||
      (firstFound.route.persistSpec !== undefined &&
        (yield* store.holds(dataKeyOf(firstFound, initialUrl), firstFound.route.persistSpec.data)))
    )
    if (kept) yield* first
    else yield* Effect.forkIn(first, scope)

    // Every route of the tree, the one the router's state and errors are typed by.
    type Tree = RoutesOf<Rt>
    const sourceRun = (state: State, source: unknown) =>
      source === null || source === undefined
        ? null
        : (state.runs.find((run) => run.source === source) ?? null)
    // The state handed out: the router's own, read typed by the routes that made it.
    const typed = (state: State) => unsafeCoerce<RouterState<Tree>>(state)
    // A run, read typed by the action of the route it names.
    const typedRun = (run: ActionRunData | null) => unsafeCoerce<ActionRunOf<Tree> | null>(run)
    // An action's error, typed by the action that failed with it.
    const typedActionError = (error: ActionErrorData | RouteNotFound) =>
      unsafeCoerce<ActionError<ActionErrorOf<Tree>> | RouteNotFound>(error)

    const router: Router<Tree> = {
      mode: backend.mode,
      // Every route of the tree under the ones given: each is an Rt or under one.
      routes: unsafeCoerce<ReadonlyArray<Tree>>(allRoutes),
      // The state, read typed by the routes (see `typed`).
      state: unsafeCoerce<SubscriptionRef.SubscriptionRef<RouterState<Tree>>>(ref),
      changes: Stream.map(SubscriptionRef.changes(ref), typed),
      snapshot: () => typed(now()),
      subscribe: (drawer) => {
        const draw = (state: State) => drawer(typed(state))
        drawers.add(draw)
        return () => drawers.delete(draw)
      },
      navigate: Effect.fn("Router.navigate")(function*(raw: string, { history = "push", key }: {
        readonly key?: string
        readonly history?: "push" | "replace"
      } = {}) {
          const url = new URL(raw, backend.currentUrl())
          const href = address(url)
          const here = backend.currentUrl()
          if (url.origin === here.origin && url.pathname === here.pathname && url.search === here.search && url.hash !== "") {
            // A jump within the page: the browser makes it, and nothing loads.
            backend.navigate(url.href, { history, info: {} })
            return { _tag: "Committed", href } as const
          }
          if (url.origin !== initialUrl.origin || !selectRoute(routes, url.pathname)) {
            backend.navigate(url.href, { history, info: {} })
            return { _tag: "DocumentLoad", href } as const
          }
          const token = `navigation:${MutableRef.incrementAndGet(tokenCount)}`
          const deferred = yield* Deferred.make<Committed, NavigationAborted | OriginErrorData>()
          MutableHashMap.set(tokens, token, deferred)
          backend.navigate(url.href, { history, info: { token, key: key ?? null } })
          return yield* Deferred.await(deferred).pipe(
            Effect.ensuring(Effect.sync(() => MutableHashMap.remove(tokens, token))),
            // A load error the navigation's own route failed with, typed by it.
            Effect.mapError((error) => unsafeCoerce<NavigationAborted | OriginError<ErrorOf<Tree>>>(error)),
          )
        }),
      back: Effect.sync(() => backend.traverse(-1)),
      forward: Effect.sync(() => backend.traverse(1)),
      reload: Effect.sync(() => backend.reload({})),
      link: (state, raw, key) => {
        const href = address(new URL(raw, backend.currentUrl()))
        const same = (pending: Pending | null) => pending?.href === href && (key === undefined || pending.key === key)
        const error = same(state.linkFailure) ? state.linkFailure!.error : null
        return { href, status: same(state.pending) ? "loading" : error ? "error" : "idle", error }
      },
      setVisit: (route, visit) =>
        Effect.gen(function*() {
          const schema = route.visitSchema
          if (!schema) return
          // The visit it is set on, taken before the encoding, which may wait: the page
          // by its screen (another address of the same route is another visit), a layout
          // by its key and the entry it is on (it stays while its pages change, and each
          // entry keeps its own).
          const before = now().screen
          const layoutBefore = layoutsOf(before).find((candidate) => candidate.routeId === route.id)
          const pageBefore = before._tag === "Ready" && before.routeId === route.id ? before.screenId : null
          if (!layoutBefore && pageBefore === null) return
          const value = yield* encoded(schema, visit)
          if (Option.isNone(value)) return
          // Written only if that visit is still the one on display; otherwise it is dropped.
          const screen = now().screen
          if (layoutBefore) {
            const layout = layoutsOf(screen).find((candidate) => candidate.routeId === route.id)
            if (!layout || layout.key !== layoutBefore.key || screen.href !== before.href) return
            writeOwn(screen.href, (own) => ({ ...own, layoutVisits: { ...own.layoutVisits, [route.id]: value.value } }))
            return yield* updateLayout(layout.key, () => ({ visit }))
          }
          if (screen.screenId !== pageBefore) return
          writeOwn(screen.href, (own) => ({ ...own, visit: value.value }))
          yield* updateScreen(screen.screenId, () => ({ visit }))
        }),
      submit: (raw, formData, source = null) =>
        Effect.suspend(() => {
          const intent = formData.get("intent")
          const url = new URL(raw, backend.currentUrl())
          if (typeof intent !== "string") return Effect.fail(new RouteNotFound({ href: address(url) }))
          return runAction(url, intent, formData, undefined, source).pipe(Effect.mapError(typedActionError))
        }),
      actionOf: (state, source) => typedRun(sourceRun(state, source)),
      actionState: (source) => Effect.sync(() => typedRun(sourceRun(now(), source))),
      onAction: (source, listener) => {
        let last = sourceRun(now(), source)
        listener(typedRun(last))
        const drawer = (state: State) => {
          const run = sourceRun(state, source)
          if (run === last) return
          last = run
          listener(typedRun(run))
        }
        drawers.add(drawer)
        return () => drawers.delete(drawer)
      },
      act: (route, intent, raw, fields = {}) =>
        Effect.suspend(() => {
          const formData = new FormData()
          for (const [name, value] of Object.entries(fields)) formData.set(name, value)
          formData.set("intent", intent)
          // What the action of this route and name gives, and fails with.
          return runAction(new URL(raw, backend.currentUrl()), intent, formData, route).pipe(
            Effect.map((result) => unsafeCoerce<ActionResultOf<typeof route, typeof intent>>(result)),
            Effect.mapError((error) => unsafeCoerce<ActionError<ActionFailureOf<typeof route, typeof intent>> | RouteNotFound>(error)),
          )
        }),
      store,
      firstScreen: Deferred.await(firstDrawn),
      forScreen: (effect) => FiberSet.run(screenFibers, effect),
    }
    return router
  }).pipe(Effect.withSpan("Router.make"))

export const Router = { make }
