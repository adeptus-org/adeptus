import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Equal,
  Exit,
  Fiber,
  FiberSet,
  MutableHashMap,
  MutableRef,
  Option,
  PubSub,
  RcMap,
  Ref,
  Result,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import { Store } from "./Store"
import { CacheSource, SnapshotStamp, VersionToken } from "./Store"
import type { CacheRead, Codec, StoreShape } from "./Store"
import * as Query from "./Query"
import { holdsRedacted } from "./redacted"
import type { LateEntry, ShippedEntry } from "./ServerPayload"
import { SessionIdentity } from "./Session"
import * as Freshness from "./Freshness"
import { NavigationId, RouteId, RunId, ScreenId } from "./Ids"
import { unsafeCoerce } from "./coerce"
import { appServices, detached } from "./services"
import {
  ActionDefect,
  ActionFailed,
  ActionGuardFailed,
  ActionRedirected,
  InvalidActionInput,
  validationIssues,
  InvalidRouteParams,
  LoadDefect,
  LoadFailed,
  InvalidRoutes,
  NavigationAborted,
  RedirectLoop,
  RouteNotFound,
  ViewUnavailable,
  InvalidSearch,
  ActionError,
  LoadError,
} from "./errors"
import { changesFragment, CommitMode, Navigation } from "../navigation/Navigation"
import type { Decision, NavigationRequest, RouterInfo } from "../navigation/Navigation"
import { Renderer } from "./Renderer"
import type { Cause as ShowCause, Target } from "./Renderer"
import { flatten, FormFields, LinkStatus, match, matchChain, rank, ResourceState, runGuards, runLoader, runnable, selectRoute, sharedIntents, Values } from "./Route"
import type { GuardedRoute, LoadContext, Resource } from "./Route"
import { isRouteQuery } from "./RouteQuery"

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
} from "./Route"

// What is on screen ---------------------------------------------------------
//
// Each piece of the router's state is a schema first, its type derived from it.
// A schema of the router's cannot know the app's types (a route's params, query,
// data, errors): there it holds the data and errors as `unknown` and the params and
// query as `Values` (decoded fields by name), which is what decoding it from outside
// gives, and the type the app reads is the schema's type with those fields typed by
// the routes (`Typed`).

/** A schema's type with some of its fields typed more closely. */
type Typed<S, T> = Omit<S, keyof T> & T

/** A layout around the page: its data, kept in place while the page under it changes. */
export const LayoutScreen = Schema.Struct({
  routeId: RouteId,
  /** The store key for its data: a change to it reaches the layout. */
  key: Schema.String,
  params: Values,
  /** Its query, decoded with its own `search` schema. */
  search: Values,
  data: Schema.Unknown,
  /** Its resources, each with its own state, as a page's. */
  resources: Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
})
export type LayoutScreen = typeof LayoutScreen.Type

/** A layout around the page, typed by its route: narrowing on `routeId` gives its
 * own params, query, data and resources. */
export type LayoutScreenOf<R> = R extends AnyRoute ? Typed<LayoutScreen, {
    readonly routeId: R["id"]
    readonly params: ParamsOf<R>
    readonly search: SearchOf<R>
    readonly data: DataOf<R>
    readonly resources: ResourcesOf<R>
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
  screenId: ScreenId,
  href: Schema.String,
}

/** A route's screen while its data loads (an `immediate` commit, a first screen). */
export const LoadingScreen = Schema.TaggedStruct("Loading", {
  ...screen,
  routeId: RouteId,
  params: Values,
  search: Values,
})

/** A route's screen with its data. */
export const ReadyScreen = Schema.TaggedStruct("Ready", {
  ...screen,
  /** The store key for this screen's data: a change to it reaches the screen. */
  key: Schema.String,
  routeId: RouteId,
  params: Values,
  /** The query, decoded with the route's `search` schema. */
  search: Values,
  data: Schema.Unknown,
  /** The layouts around the page, outermost first. */
  layouts: Schema.Array(LayoutScreen),
  /** Each resource's own state: they arrive after the screen is drawn. */
  resources: Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
})

/** A route's screen whose load failed at the destination. */
export const FailedScreen = Schema.TaggedStruct("Failed", {
  ...screen,
  routeId: RouteId,
  params: Values,
  search: Values,
  error: LoadError,
  /** The layouts that loaded: the error is drawn inside the innermost of them. */
  layouts: Schema.Array(LayoutScreen),
})

/** A route's screen whose address does not decode. */
export const InvalidScreen = Schema.TaggedStruct("Invalid", {
  ...screen,
  routeId: RouteId,
  error: Schema.Union([InvalidRouteParams, InvalidSearch]),
})

/** An address no route matches. */
export const NotFoundScreen = Schema.TaggedStruct("NotFound", {
  ...screen,
  routeId: Schema.Null,
  error: RouteNotFound,
})

/** Any screen, as a schema: what decodes one from outside, its route's types `unknown`.
 * A tagged union: `Screen.match` asks for every kind of screen, and `Screen.isAnyOf`
 * tells some of them apart, so no reader of a screen compares its `_tag` by hand. */
export const Screen = Schema.Union([LoadingScreen, ReadyScreen, FailedScreen, InvalidScreen, NotFoundScreen]).pipe(
  Schema.toTaggedUnion("_tag"),
)

/** The layouts around a screen's page, outermost first: only a screen whose layouts
 * loaded has any. The one place that says which screens those are. */
export const layoutsOf: (screen: typeof Screen.Type) => ReadonlyArray<LayoutScreen> = Screen.match({
  Ready: (screen) => screen.layouts,
  Failed: (screen) => screen.layouts,
  Loading: () => [],
  Invalid: () => [],
  NotFound: () => [],
})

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
 * route's own params, data, resources and errors, with no cast. */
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
  id: NavigationId,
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
  id: RunId,
  /** The route whose action it is. */
  routeId: RouteId,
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
 * test), the routes' own types `unknown` (their params and query, `Values`). */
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
  /** Whether a screen's resources are delivered to it. Defaults to true; a server
   * that renders the first screen leaves them to the client, and only starts those
   * that are queries, into its store, as soon as their route's data is here. */
  readonly resources?: boolean
  /** Told of each resource's load started before its screen commits, with its answer:
   * a server ships that answer instead of loading it again. */
  readonly onResourceStarted?: (key: string, answer: Effect.Effect<CacheRead, LoadErrorData>) => void
  /** Contexts already acquired by the server for this request's initial branch. */
  readonly initialGuards?: ReadonlyMap<AnyRoute, Context.Context<never>>
  /** Entries a server's render shipped (`ServerPayload.entries`): those the first
   * screen reads are put in the store as answers of the network, before it is
   * decided, so it is drawn from them at once. */
  readonly hydrate?: {
    readonly identity: string
    readonly entries: ReadonlyArray<ShippedEntry>
    /** The render they came from: a late entry of another is never adopted. */
    readonly render?: string
    /** Entries the server is still loading, sent later in `late`: the screen waits for
     * them instead of asking for them, until `late` ends. */
    readonly pending?: ReadonlyArray<{ readonly key: string; readonly query: string }>
    readonly late?: Stream.Stream<LateEntry>
  }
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
  readonly subscribe: (listener: (state: RouterState<Rt>) => void, options?: {
    /** A renderer's synchronous DOM update is part of a successful commit. */
    readonly render?: boolean
  }) => () => void
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: "push" | "replace" },
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | OriginError<ErrorOf<Rt>>>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  readonly link: (state: RouterState<Rt>, href: string, key?: string) => LinkState<ErrorOf<Rt>>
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
  /** Where a guard led the document's first screen instead (`Route.redirect`), if one
   * did: what a server answers with a 302. */
  readonly redirected: () => string | null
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
/** How many redirects in a row a navigation follows before it is a failure. */
const MAX_REDIRECTS = 5

const address = (url: URL) => url.pathname + url.search + url.hash
const dataKeyOf = (found: Match, url: URL) => found.route.keyOf(found.params, url, found.search)
const resourceKeyOf = (dataKey: string, name: string) => `${dataKey}#${name}`

/** What names an intent's runs in the state's `actions`: the page's path and the
 * intent. By path, so whatever query the page was opened with: a form posts to its
 * page's path. Said here once, for the router that writes it and whoever reads it. */
export const actionKeyOf = (url: URL, intent: string): string => `${url.pathname}#${intent}`

/** The loads of a navigation's resources started before it commits, by key. */
type Started = Map<string, Fiber.Fiber<CacheRead, LoadErrorData>>

/** What the router keeps in a history entry, under its own key. The entry's state
 * outlives the page and any code may write it: it is decoded as it is read. Each
 * value in it is encoded with its own route's schema, and decoded with it in turn. */
const Snapshot = Schema.Struct({
  version: VersionToken,
  usableUntil: Schema.optional(SnapshotStamp.fields.usableUntil),
  epochs: Schema.optional(SnapshotStamp.fields.epochs),
  value: Schema.Unknown,
})
const OwnState = Schema.Struct({
  /** The session it was written for: another session's is not read as its own. */
  identity: Schema.optional(Schema.String),
  /** The loader's data: a snapshot of its cache key at `version`. */
  data: Schema.optional(Schema.Struct({ href: Schema.String, key: Schema.String, ...Snapshot.fields })),
  resources: Schema.optional(Schema.Record(Schema.String, Schema.Struct({ ...Snapshot.fields, key: Schema.optional(Schema.String) }))),
})
type OwnState = typeof OwnState.Type
const EntryState = Schema.Struct({ [STATE_KEY]: OwnState })

const ownState = (entryState: unknown): OwnState =>
  Option.match(Schema.decodeUnknownOption(EntryState)(entryState), {
    onNone: () => ({}),
    onSome: (state) => state[STATE_KEY],
  })

type Found = Match & { invalid: null }

export const make = <Rt extends AnyRoute>(
  options: RouterOptions<Rt>,
  // The routes given and every one under them: their screens, and the services every
  // loader, resource and action of the whole tree needs.
): Effect.Effect<Router<RoutesOf<Rt>>, InvalidRoutes, Navigation | Store | Scope.Scope | ServicesOf<Rt>> =>
  Effect.gen(function*() {
    // An intent names one action on a branch: a form says no route, and an action's
    // state is told by address and intent. Refused before anything starts.
    const shared = sharedIntents(options.routes)
    if (shared.length) return yield* new InvalidRoutes({ intents: shared })
    const backend = yield* Navigation
    const store = yield* Store
    // The clock of the app, taken once as the store takes its own: a snapshot's time is
    // read against the clock that stamped it, whatever fiber asks.
    const clock = yield* Clock.Clock
    const scope = yield* Scope.Scope
    // Whose data the store holds: the app's session says, the router follows it.
    const session = yield* SessionIdentity
    const identity = MutableRef.make(yield* session.current)
    const branchRegistry = yield* RcMap.make({
      lookup: (branch: Scope.Closeable) => Effect.acquireRelease(
        Effect.suspend(() => branch.state._tag === "Closed" ? Effect.interrupt : Effect.succeed(branch)),
        (scope, exit) => Scope.close(scope, exit),
      ),
    })
    const newGeneration = Effect.gen(function*() {
      return { scope: yield* Scope.fork(scope, "parallel"), display: null as Scope.Closeable | null, ready: yield* Deferred.make<void>() }
    })
    let generation = yield* newGeneration
    yield* Deferred.succeed(generation.ready, undefined)
    // Either owner can stop the work: closing the generation, or interrupting its caller.
    const owned = <A, E>(owner: Scope.Scope, task: Effect.Effect<A, E>) =>
      Effect.acquireUseRelease(Effect.forkIn(task, owner, { startImmediately: true }), Fiber.join, Fiber.interrupt)
    if (MutableRef.get(identity) !== "") yield* store.rotate(MutableRef.get(identity))
    // The app's services: what every route of the tree needs but what their guards give.
    // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
    const services = appServices(yield* Effect.context<ServicesOf<Rt>>())
    const routes = rank(options.routes)
    // Every route, layouts and children included, to find one by its id.
    const allRoutes = flatten(options.routes)
    // What `router.navigate` waits for, by the token it sends with its navigation.
    interface Operation {
      readonly deferred: Deferred.Deferred<Committed | DocumentLoad, NavigationAborted | OriginErrorData>
      href: string
      attempt: number
    }
    const tokens = MutableHashMap.empty<string, Operation>()
    yield* Effect.addFinalizer(() => Effect.forEach(MutableHashMap.values(tokens), (operation) =>
      Deferred.fail(operation.deferred, new NavigationAborted({ href: operation.href })), { discard: true }))
    const tokenCount = MutableRef.make(0)
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    // Runs what the browser or the DOM starts (a dropped request, a view transition's
    // update) in this scope, and ends with it. Detached: each starts its own trace.
    const fork = yield* detached(FiberSet.makeRuntime<never>())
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
    const drawers = new Map<(state: State) => void, boolean>()
    const screens = MutableRef.make(0)
    const nextScreen = (): ScreenId => ScreenId.make(MutableRef.incrementAndGet(screens))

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

    // The state the drawers were last called with: a state is drawn once.
    let lastDrawn: State | undefined
    /** Calls every drawer with the state as it is now, in one synchronous step, and
     * says what failed. A fiber may yield between its change and its drawing, and
     * another change be made and drawn meanwhile: drawn from the state there is, never
     * from the one it made, an older screen is never drawn over a newer one. */
    const drawNow = Effect.sync(() => {
      const state = now()
      const failed: { render: Cause.Cause<never> | undefined; readonly observers: Array<unknown> } = { render: undefined, observers: [] }
      if (state === lastDrawn) return failed
      lastDrawn = state
      for (const [drawer, renders] of drawers) {
        const drawn = Result.try(() => drawer(state))
        if (Result.isSuccess(drawn)) continue
        if (renders) failed.render ??= Cause.die(drawn.failure)
        else failed.observers.push(drawn.failure)
      }
      return failed
    })

    /** Changes the state in one step, the change worked out from the state it
     * changes (`undefined`: none), and draws what it made. Read and written apart, two
     * changes at once could each write over the other's. */
    const publishWith = Effect.fnUntraced(function*(change: (state: State) => Partial<State> | undefined) {
      const changed = yield* SubscriptionRef.modifySome(ref, (state) => {
        const patch = change(state)
        if (patch === undefined) return [false, Option.none<State>()] as const
        return [true, Option.some<State>({ ...state, ...patch })] as const
      })
      if (!changed) return
      const failed = yield* drawNow
      yield* Effect.forEach(failed.observers, (error) => Effect.logError("Router observer failed", error), { discard: true })
      if (failed.render) return yield* Effect.failCause(failed.render)
    })
    const publish = (patch: Partial<State>) => publishWith(() => patch)
    // Background listeners must remain subscribed after a failed DOM update. A
    // commit itself still propagates the renderer failure to its navigation.
    const reportDrawFailure = (cause: Cause.Cause<never>) => Cause.hasInterruptsOnly(cause)
      ? Effect.failCause(cause)
      : Effect.logError("Background screen update failed", cause)
    /** What the router does behind a screen has no navigation to fail, and nobody
     * waits for its fiber: its failure is logged. An interruption stays one. */
    const reportBackground = (message: string) => (cause: Cause.Cause<unknown>) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logError(message, cause)
    /** A load behind a screen that fails leaves the screen as it is: said in the log. */
    const keepShown = Effect.ignore({ log: "Warn", message: "A screen's data could not be loaded again behind it" })

    /** Changes the screen on display in place, if it is still the one given. */
    const updateScreen = (owner: Found, screenId: ScreenId, change: (screen: ReadyData) => Partial<ReadyData>) =>
      publishWith(({ screen }) =>
        screen.screenId === screenId && screen._tag === "Ready" && screen.params === owner.params ? { screen: { ...screen, ...change(screen) } } : undefined
      ).pipe(Effect.withSpan("Router.updateScreen"))

    const firstRedirect = MutableRef.make<string | null>(null)
    const operationOf = (info: RouterInfo) => {
      const entry = info.token === undefined ? undefined : Option.getOrUndefined(MutableHashMap.get(tokens, info.token))
      return entry?.attempt === (info.redirects ?? 0) ? entry : undefined
    }
    const settle = Effect.fn("Router.settle")(function*(
      info: RouterInfo,
      outcome: Result.Result<Committed | DocumentLoad, NavigationAborted | OriginErrorData>,
    ) {
      const operation = operationOf(info)
      if (!operation) return
      yield* Result.isSuccess(outcome)
        ? Deferred.succeed(operation.deferred, outcome.success)
        : Deferred.fail(operation.deferred, outcome.failure)
    })
    const abortAttempt = (info: RouterInfo, href: string) =>
      settle(info, Result.fail(new NavigationAborted({ href })))
    const navigateBackend = (url: URL, history: "push" | "replace", info: RouterInfo) =>
      backend.navigate(url.href, { history, info, onAbort: () => fork(abortAttempt(info, address(url))) })

    const navigateFragment = (url: URL, history: "push" | "replace") =>
      Effect.suspend(() => {
        const href = address(url)
        const committed = backend.navigate(url.href, { history, info: {} })?.committed
        const outcome: Committed = { _tag: "Committed", href }
        return committed
          ? Effect.as(Effect.tryPromise({ try: () => committed, catch: () => new NavigationAborted({ href }) }), outcome)
          : Effect.succeed(outcome)
      })

    // The cache -------------------------------------------------------------

    const asLoadError = (routeId: RouteId) => (cause: Cause.Cause<unknown>) => {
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
      found: Found,
      load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, ServicesOf<Rt>>,
      force: boolean,
      schema: Codec | undefined,
      freshness?: () => Freshness.Freshness | undefined,
      tags?: (data: unknown) => ReadonlyArray<string>,
    ) => {
      const owner = generation
      const leases = branchesOf(found)
      // In a scope of its own, closed when the load ends: what the loader acquires is
      // released then, not when the router stops, and its signal is aborted with it.
      const task = Effect.scoped(
        Effect.flatMap(Effect.abortSignal, load).pipe(Effect.provide(servicesFor(found))),
      )
      return store.read(key, {
        staleMillis,
        force,
        schema,
        freshness,
        tags,
        // A shared Store load may outlive its first reader. Hold the services
        // in the loader fiber itself until its last use.
        load: leases.length ? owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))) : task,
      }).pipe(Effect.catchCause(asLoadError(found.route.id)))
    }

    const read = (found: Found, url: URL, formData: FormData | null, force: boolean, schema?: Codec): Effect.Effect<CacheRead, LoadErrorData> => {
      // A route that reads a query reads its entry as any data, with the query's timing,
      // tags and schema: the store is the one cache.
      const query = queryAt(found, url)?.source.definition
      // What the response said of its timing, for a route that goes by HTTP.
      let said: Freshness.Freshness | undefined
      // What the queries a load of its own read allow, if it read any.
      let fromReads: Freshness.Freshness | undefined
      const http = (query?.freshness ?? found.route.freshness) === "http"
      const key = dataKeyOf(found, url)
      // A load of data memory has held is a revalidation: the browser's HTTP cache is
      // asked to check with the server, not to answer with its own copy.
      const mode: RequestCache = force || store.knows(key) ? "no-cache" : "default"
      return readKey(
        dataKeyOf(found, url),
        query?.staleMillis ?? found.route.staleMillis,
        found,
        (signal) => {
          // The route's own services, erased by `AnyRoute`: the tree's, which the app provides.
          const run = unsafeCoerce<(context: LoadContext) => Effect.Effect<unknown, unknown, ServicesOf<Rt>>>(found.route[runLoader])({
            params: found.params,
            search: found.search,
            url,
            signal,
            formData,
            cache: mode,
            respond: (response) => {
              if (http) said = Freshness.fromHeaders(response instanceof Headers ? response : response.headers)
            },
          })
          // What it reads (a load of its own, or a query built from others): the store
          // hears it, so a later change to one of them makes this old, and it is
          // kept for no longer than they are (`no-store` in one: by nobody).
          return Effect.map(Query.tracking(store, key, query ? Query.ownMillisOf(query) : found.route.staleMillis, run), (tracked) => {
            fromReads = tracked.bound
            return tracked.data
          })
        },
        force,
        schema ?? query?.success,
        // A query's entry is timed as its query reads it (`whenStale`).
        () => Freshness.combined(query ? Query.timingOf(query, http ? said : undefined) : http ? said : undefined, fromReads),
        // What the data answers to besides its key, for an action's `invalidates`. A
        // query's entries answer to the query (`invalidate()`) and to its own tags.
        (data) => query
          ? [Query.tagOf(query.name), ...query.tags(queryAt(found, url)!.args)]
          : found.route.tagsOf(found.params, data, found.search),
      ).pipe(Effect.withSpan("Router.load", { attributes: { route: found.route.id, key, force } }))
    }


    // Guards ------------------------------------------------------------------

    const guarded = new WeakMap<GuardedRoute, Context.Context<ServicesOf<Rt>>>()
    const mounted = new WeakMap<object, { found: Found; generation: typeof generation; resources: Map<string, string> }>()
    const servicesFor = (at: Found) => guarded.get(at) ?? services

    const branches = new WeakMap<GuardedRoute, ReadonlyArray<Scope.Closeable>>()
    const branchesOf = (at: GuardedRoute) => branches.get(at) ?? []
    const borrow = (leases: ReadonlyArray<Scope.Closeable>) =>
      Effect.forEach(leases, (scope) => RcMap.get(branchRegistry, scope), { discard: true })

    const guardBranch = Effect.fnUntraced(function*(branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial = false) {
      const reused = new Map<GuardedRoute, Context.Context<never>>()
      let parents: ReadonlyArray<Scope.Closeable> = []
      for (const at of branch) {
        const server = initial ? options.initialGuards?.get(at.route) : undefined
        if (server) reused.set(at, server)
        else if (at.route.guards.length > 0) {
          // Reuse the guard only under the same parent services. Two concurrent
          // attempts for a fresh match get independent scopes.
          let own: Scope.Closeable | undefined
          for (const layout of layoutsOf(now().screen)) {
            const owner = mounted.get(layout.params)
            if (owner?.generation !== generation || owner.found.route !== at.route ||
                !Equal.equals(layout.params, at.params) || !Equal.equals(layout.search, at.search)) continue
            const prior = branchesOf(owner.found)
            if (prior.length !== parents.length + 1 || !parents.every((p, i) => p === prior[i])) continue
            own = prior[parents.length]!
            reused.set(at, servicesFor(owner.found))
            break
          }
          own ??= yield* Scope.make()
          yield* RcMap.get(branchRegistry, own).pipe(Scope.provide(attempt))
          parents = [...parents, own]
        }
        branches.set(at, parents)
      }
      return yield* runGuards(branch, url, services, (at) => reused.get(at),
        (at, context) => guarded.set(at, unsafeCoerce<Context.Context<ServicesOf<Rt>>>(context)),
        (at) => branchesOf(at).at(-1),
      ).pipe(Scope.provide(attempt))
    })

    // Acquire the next display's services before releasing the previous display.
    // RcMap removes each resource when its last attempt, display, action or load ends.
    const mountBranches = (leases: ReadonlyArray<Scope.Closeable>, id: NavigationId) => Effect.uninterruptible(Effect.gen(function*() {
      const owner = generation
      const next = leases.length ? yield* Scope.fork(owner.scope, "sequential") : null
      if (next) yield* borrow(leases).pipe(Scope.provide(next), Effect.onError((cause) => Scope.close(next, Exit.failCause(cause))))
      if (generation !== owner || id !== (yield* Ref.get(shown))) {
        if (next) yield* Scope.close(next, Exit.interrupt())
        return
      }
      const previous = owner.display
      owner.display = next
      if (previous) yield* Scope.close(previous, Exit.void)
    }))

    /** The query an address of a route reads, if the route reads one. */
    const queryAt = (found: Found, url: URL) => found.route.queryOf(found.params, url, found.search)
    /** The schema a route's data is kept with: the one it names, or its query's. */
    const dataCodecOf = (found: Found, url: URL): Codec | undefined =>
      queryAt(found, url)?.source.definition.success

    // Resources -------------------------------------------------------------

    // Late entries ------------------------------------------------------------
    //
    // A server's render may send a resource's entry after the first screen, in the
    // same response. Each is reserved: whoever would load it waits for it instead, and
    // adopts it in the store as the network's answer (or its typed failure). When the
    // response ends (or is cut), what never came is released, and loaded as any other.
    // One written in the store since it was reserved (a change made meanwhile) is not
    // adopted: it is older than what the store has.
    const reserved = new Map<string, { readonly arrived: Deferred.Deferred<ShippedEntry | null>; readonly version: string }>()
    /** What a shipped entry was built from, told to this store at the versions it has
     * of them now: a later change to one of them here makes it old. */
    const builtFromShipped = Effect.fnUntraced(function*(key: string, entry: ShippedEntry) {
      if (!entry.builtFrom?.length) return
      const reads = yield* Effect.forEach(entry.builtFrom, (dep) => Effect.map(store.version(dep), (version) => [dep, version] as const))
      yield* store.dependOn(key, new Map(reads))
    })
    // The first screen's data as a server's render shipped it: answered by the
    // network for this very response, so that screen draws it as it is, without
    // asking again (a `no-cache` entry is stale at once). The next visit asks.
    const shippedForFirst = new Set<string>()
    // The first screen's failure as a server's render shipped it: that screen draws it
    // (its error view, its retry) instead of loading again. A retry or the next visit loads.
    const failedForFirst = new Map<string, LoadErrorData>()

    /** What a reserved resource came as: not reserved or never came (`load` it),
     * adopted in the store (`adopted`: read it, and nothing behind it), or its failure. */
    const awaitShipped = Effect.fn("Router.awaitShipped")(function*(
      key: string,
      resource: Resource,
      routeId: RouteId,
    ): Effect.fn.Return<"load" | "adopted" | LoadErrorData> {
      const reservation = reserved.get(key)
      if (!reservation || !isRouteQuery(resource)) return "load"
      const entry = yield* Deferred.await(reservation.arrived)
      reserved.delete(key)
      if (!entry || (yield* store.version(key)) !== reservation.version) return "load"
      const query = resource.source.definition
      if (entry.result._tag === "Success") {
        const value = yield* decoded(Schema.toCodecJson(query.success), entry.result.value)
        if (Option.isNone(value)) return "load"
        yield* store.adopt(key, value.value, { lifetime: entry.lifetime, schema: query.success, tags: [Query.tagOf(query.name), ...query.tags(resource.args)], ifVersion: reservation.version })
        yield* builtFromShipped(key, entry)
        return "adopted"
      }
      if (entry.result._tag === "Defect") return "load"
      const error = yield* decoded(Schema.toCodecJson(query.error), entry.result.error)
      return Option.isSome(error) ? new LoadFailed({ routeId, error: error.value }) : "load"
    })

    // Resource bindings belong to the match that will be mounted. Preparing a
    // concurrent navigation must never change the bindings of the visible screen.
    const mountOwner = (found: Found) => {
      const owner = { found, generation, resources: new Map<string, string>() }
      mounted.set(found.params, owner)
      return owner
    }

    const resourceRead = Effect.fnUntraced(function*(owner: Found, url: URL, name: string, resource: Resource) {
      const local = resourceKeyOf(dataKeyOf(owner, url), name)
      // Only queries: what the types say (`Route.query`), and the app's bug otherwise.
      if (!isRouteQuery(resource)) return yield* Effect.die(new Error(`Resource ${name} of ${owner.route.id} is not a Route.query`))
      const query = resource.source.definition
      const encodedKey = yield* Effect.result(Query.entryKey(query, resource.args))
      const key = Result.isSuccess(encodedKey) ? encodedKey.success : local
      let timing: Freshness.Freshness | undefined
      let bound: Freshness.Freshness | undefined
      const http = query.freshness === "http"
      const load = (signal: AbortSignal): Effect.Effect<unknown, unknown, ServicesOf<Rt>> =>
        Effect.gen(function*() {
          if (Result.isFailure(encodedKey)) return yield* Effect.die(encodedKey.failure)
          timing = undefined
          const fetcher = yield* unsafeCoerce<Effect.Effect<Query.Fetcher<unknown, unknown, unknown>, never, ServicesOf<Rt>>>(resource.source)
          // A query built from others: told when they change, as any read of it is.
          const tracked = yield* Query.tracking(store, key, Query.ownMillisOf(query), fetcher(resource.args, {
            signal, cache: store.knows(key) ? "no-cache" : "default",
            respond: (response) => {
              if (http) timing = Freshness.fromHeaders(response instanceof Headers ? response : response.headers)
            },
          }))
          bound = tracked.bound
          return tracked.data
        })
      return {
        key, staleMillis: query.staleMillis, schema: query.success,
        tags: () => [Query.tagOf(query.name), ...query.tags(resource.args)],
        freshness: () => Freshness.combined(Query.timingOf(query, http ? timing : undefined), bound), load,
      }
    })

    /** A route's resources, started as soon as its data is here: beside whatever
     * else the commit waits for (a slow layout), not after it. Only into the store:
     * the screen it commits reads them there, joining a load under way, and one the
     * navigation never commits stays there for whoever reads it next; one that may not
     * be kept (`no-store`) is handed to that screen only. Not for what the store holds
     * or what a server's render reserved; on a server (no `resources`), only queries. */
    const startResources = Effect.fnUntraced(function*(at: Found, url: URL, data: unknown, into: Started) {
      for (const [name, resource] of Object.entries(at.route.resourcesOf({ data, params: at.params, search: at.search }))) {
        // On a server, only what it may ship: a query, and none whose schemas hold a secret.
        if (options.resources === false && (!isRouteQuery(resource) ||
          [resource.source.definition.args, resource.source.definition.success, resource.source.definition.error].some(holdsRedacted))) continue
        const read = yield* resourceRead(at, url, name, resource)
        if (reserved.has(read.key) || into.has(read.key) || store.peek(read.key, Infinity)) continue
        const fiber = yield* Effect.forkIn(readKey(read.key, read.staleMillis, at, read.load, false, read.schema, read.freshness, read.tags), scope)
        into.set(read.key, fiber)
        options.onResourceStarted?.(read.key, Fiber.join(fiber))
      }
    })

    /** The screen of a route whose data is here. Resources the cache holds are
     * Ready at once, so Back finds them as they were; the rest are Loading. */
    const readyScreen = Effect.fn("Router.readyScreen")(function*(
      found: Found,
      url: URL,
      data: unknown,
      layouts: ReadonlyArray<LayoutScreen> = [],
      // False for a no-store response: nothing of it goes to the history entry.
      keep = true,
      // The id of the screen it updates in place, if it does.
      screenId: ScreenId = nextScreen(),
      // Its resources' loads, started as soon as its data was here.
      early: Started = new Map(),
    ) {
        const key = dataKeyOf(found, url)
        const owner = mountOwner(found)
        const effects = found.route.resourcesOf({ data, params: found.params, search: found.search })
        const resources: Record<string, typeof ResourceData.Type> = {}
        const schemas = new Map<string, Codec>()
        const toLoad: Array<Effect.Effect<void>> = []
        for (const [name, resource] of Object.entries(effects)) {
          const read = yield* resourceRead(found, url, name, resource)
          owner.resources.set(name, read.key)
          schemas.set(name, read.schema)
          const held = store.peek(read.key, read.staleMillis)
          resources[name] = held ? { _tag: "Ready", value: held.data } : { _tag: "Loading" }
          // One started for this screen is its answer, however briefly it stays fresh.
          if (!held || held.stale) toLoad.push(loadResource(found, url, screenId, name, resource, read, held !== null && !early.has(read.key), early.get(read.key)))
        }
        const screen: ReadyData = {
          _tag: "Ready",
          screenId,
          key,
          href: address(url),
          routeId: found.route.id,
          params: found.params,
          search: found.search,
          data,
          layouts,
          resources,
        }
        // Started once the screen is drawn, for that screen only: another screen
        // interrupts the waiting, never the load, whose result stays in the cache.
        const href = address(url)
        const persistHeld = Effect.andThen(
          persistData(found, url, screenId, key, data, keep),
          !keep ? Effect.void : Effect.forEach(
            Object.entries(resources),
            ([name, state]) =>
              state._tag === "Ready" ? persistResource(found.route, href, screenId, owner.resources.get(name)!, name, state.value, schemas.get(name)) : Effect.void,
            { discard: true },
          ),
        )
        const load = options.resources === false ? Effect.void : Effect.forEach(
          toLoad,
          (job) => FiberSet.run(screenFibers, job),
          { discard: true },
        )
        return { screen, start: Effect.andThen(persistHeld, load) }
      })

    /** The binding that requested a value owns its delivery, including no-store
     * responses and failures, which have no Store notification. */
    const loadResource = Effect.fn("Router.loadResource")(function*(
      found: Found, url: URL, pageScreenId: ScreenId | null, name: string,
      resource: Resource, read: Effect.Success<ReturnType<typeof resourceRead>>, force: boolean,
      // Its load, if one was started before the screen committed: its answer is this one's.
      early?: Fiber.Fiber<CacheRead, LoadErrorData>,
    ): Effect.fn.Return<void> {
      const deliver = (value: ResourceState<unknown, unknown>) => publishWith(({ screen }) => {
        if (mounted.get(found.params)?.resources.get(name) !== read.key) return undefined
        const replace = <P extends LayoutScreen | ReadyData>(part: P) => ({
          ...part, resources: { ...part.resources, [name]: value },
        })
        if (pageScreenId !== null) {
          return screen._tag === "Ready" && screen.params === found.params && screen.screenId === pageScreenId
            ? { screen: replace(screen) } : undefined
        }
        if (screen._tag !== "Ready" && screen._tag !== "Failed") return undefined
        if (!screen.layouts.some((layout) => layout.params === found.params)) return undefined
        return { screen: { ...screen, layouts: screen.layouts.map((layout) =>
          layout.params === found.params ? replace(layout) : layout) } }
      })
      const shipped = yield* awaitShipped(read.key, resource, found.route.id)
      if (shipped !== "load" && shipped !== "adopted") return yield* deliver({ _tag: "Failed", error: shipped })
      const result = yield* Effect.result(early && !force ? Fiber.join(early) : readKey(read.key, read.staleMillis, found, read.load, force,
        read.schema, read.freshness, read.tags))
      if (Result.isFailure(result)) return yield* deliver({ _tag: "Failed", error: result.failure })
      const answer = result.success
      if (pageScreenId !== null && answer.keep && mounted.get(found.params)?.resources.get(name) === read.key) {
        yield* persistResource(found.route, address(url), pageScreenId, read.key, name, answer.data, read.schema)
      }
      yield* deliver({ _tag: "Ready", value: answer.data })
      if (answer.source !== "network" && !force && shipped !== "adopted") {
        yield* loadResource(found, url, pageScreenId, name, resource, read, true)
      }
    })

    /** Recompute bindings from the current data. An encoder may suspend while
     * another write changes the data, so install the entire plan only if it
     * still describes the same mounted part. */
    const reconcileResources = Effect.fn("Router.reconcileResources")(function*(
      part: LayoutScreen | ReadyData, url: URL, pageScreenId: ScreenId | null, force: boolean,
    ) {
      const owner = mounted.get(part.params)
      if (owner?.generation !== generation || options.resources === false) return
      const found = owner.found
      const effects = found.route.resourcesOf({ data: part.data, params: found.params, search: found.search })
      if (!owner.resources.size && !Object.keys(effects).length) return
      const plan = yield* Effect.forEach(Object.entries(effects), ([name, resource]) =>
        Effect.map(resourceRead(found, url, name, resource), (read) => ({ name, resource, read })))
      const jobs: Array<Effect.Effect<void>> = []
      yield* publishWith(({ screen }) => {
        if (screen._tag !== "Ready" && screen._tag !== "Failed") return undefined
        const current = pageScreenId !== null
          ? (screen._tag === "Ready" && screen.screenId === pageScreenId ? screen : undefined)
          : screen.layouts.find((layout) => layout.params === found.params)
        if (current?.params !== found.params || !Object.is(current.data, part.data)) return undefined
        const next: Record<string, ResourceState<unknown, unknown>> = {}
        let changed = owner.resources.size !== plan.length
        for (const { name, resource, read } of plan) {
          const same = owner.resources.get(name) === read.key
          const held = store.peek(read.key, read.staleMillis)
          next[name] = same && current.resources[name] ? current.resources[name]!
            : held ? { _tag: "Ready", value: held.data } : { _tag: "Loading" }
          changed ||= !same
          if (force || (!same && (!held || held.stale))) {
            jobs.push(loadResource(found, url, pageScreenId, name, resource, read, force || held !== null))
          }
        }
        if (!changed) return undefined
        owner.resources.clear()
        for (const { name, read } of plan) owner.resources.set(name, read.key)
        return pageScreenId !== null ? { screen: { ...screen, resources: next } }
          : { screen: { ...screen, layouts: screen.layouts.map((layout) =>
            layout === current ? { ...layout, resources: next } : layout) } }
      })
      yield* Effect.forEach(jobs, (job) => FiberSet.run(screenFibers, job), { discard: true })
    })

    const refreshResources = Effect.fn("Router.refreshResources")(function*() {
      const screen = now().screen
      if (screen._tag !== "Ready" && screen._tag !== "Failed") return
      const url = new URL(screen.href, backend.currentUrl())
      for (const part of screen.layouts) yield* reconcileResources(part, url, null, true)
      if (screen._tag === "Ready") yield* reconcileResources(screen, url, screen.screenId, true)
    })

    /** Loads a screen's data again behind it, in the router's scope. */
    const revalidate = (found: Found, url: URL, screenId: ScreenId) =>
      read(found, url, null, true).pipe(
        Effect.tap(({ data, keep }) => persistData(found, url, screenId, dataKeyOf(found, url), data, keep)),
        Effect.flatMap(({ data }) =>
          Effect.andThen(
            updateScreen(found, screenId, () => ({ data })),
            publishWith(({ screen }) => screen.screenId === screenId ? { source: "network" } : undefined),
          )
        ),
        keepShown,
        Effect.catchCause(reportDrawFailure),
        Effect.forkIn(generation.scope),
      )

    // The app's schemas (what a route persists) may be asynchronous: they
    // are run as Effects. One that fails is a value that is not there.
    const decoded = (schema: Codec, raw: unknown) => Effect.option(Schema.decodeUnknownEffect(schema)(raw))
    const encoded = (schema: Codec, value: unknown) => Effect.option(Schema.encodeUnknownEffect(schema)(value))

    // Persist ---------------------------------------------------------------

    /** Merges into the router's part of the current entry's state, if that entry
     * is still the one at `href`. */
    const writeOwn = (href: string, patch: (own: OwnState) => OwnState | undefined) => {
      if (address(backend.currentUrl()) !== href) return
      const entry = backend.currentState()
      const base = typeof entry === "object" && entry !== null ? entry : {}
      // Another session's part of the entry is not this one's to build on.
      const own = ownState(entry)
      const mine = (own.identity ?? "") === MutableRef.get(identity) ? own : {}
      const next = patch(mine)
      if (next) backend.setState({ ...base, [STATE_KEY]: { ...next, identity: MutableRef.get(identity) } })
    }

    const persistSnapshot = Effect.fnUntraced(function*(
      href: string, screenId: ScreenId, key: string, schema: Codec, data: unknown,
      keep: boolean, merge: (own: OwnState, snapshot: typeof Snapshot.Type | null) => OwnState | undefined,
    ) {
      if (now().screen.screenId !== screenId || address(backend.currentUrl()) !== href) return
      const stamp = keep && store.snapshot(key, data)
      if (!stamp) {
        // A validation may revoke a previously cacheable response. A fresh document
        // with memory-only versions must not restore its old copy from this entry.
        if (!store.peek(key, 0)) writeOwn(href, (own) => merge(own, null))
        return
      }
      const owner = generation
      const entryId = backend.currentEntryId?.()
      const value = yield* encoded(schema, data)
      if (Option.isNone(value) || !(yield* store.isCurrent(key, stamp.version))) return
      if (generation !== owner || now().screen.screenId !== screenId || backend.currentEntryId?.() !== entryId) return
      if (store.snapshot(key, data)?.version === stamp.version) {
        writeOwn(href, (own) => merge(own, { ...stamp, value: value.value }))
      }
    })

    const persistData = Effect.fn("Router.persistData")(function*(found: Found, url: URL, screenId: ScreenId, key: string, data: unknown, keep: boolean) {
      const schema = found.route.persists ? dataCodecOf(found, url) : undefined
      const screen = now().screen
      if (!schema || screen._tag !== "Ready" || screen.key !== key) return
      const href = address(url)
      yield* persistSnapshot(href, screenId, key, schema, data, keep, (own, snap) => {
        if (snap) return { ...own, data: { href, key, ...snap } }
        if (own.data) {
          const { data: _, ...rest } = own
          return rest
        }
      })
    })

    const persistResource = Effect.fn("Router.persistResource")(function*(route: AnyRoute, href: string, screenId: ScreenId, key: string, name: string, value: unknown, codec: Codec | undefined, keep = true) {
      // Kept with its query's own schema, if the route keeps what it shows.
      const schema = route.persists ? codec : undefined
      if (schema) yield* persistSnapshot(href, screenId, key, schema, value, keep, (own, snap) => {
        if (snap) return { ...own, resources: { ...own.resources, [name]: { ...snap, key } } }
        if (own.resources && Object.hasOwn(own.resources, name)) {
          const { [name]: _, ...resources } = own.resources
          return { ...own, resources }
        }
      })
    })

    /** The data an entry kept for this address, if it decodes and nothing has been
     * written to its key since the snapshot was taken. */
    const keptData = Effect.fn("Router.keptData")(function*(found: Found, url: URL, entryState: unknown) {
        const own = ownState(entryState)
        // Taken for another session: never drawn for this one.
        if ((own.identity ?? "") !== MutableRef.get(identity)) return null
        const kept = own.data
        const key = dataKeyOf(found, url)
        const schema = found.route.persists ? dataCodecOf(found, url) : undefined
        if (!schema || !kept || kept.href !== address(url) || kept.key !== key) return null
        const query = queryAt(found, url)
        if (kept.usableUntil === undefined && (query?.source.definition.freshness ?? found.route.freshness) === "http") return null
        if (kept.usableUntil != null && clock.currentTimeMillisUnsafe() >= kept.usableUntil) return null
        if (!(yield* store.isCurrent(key, kept.version))) return null
        const data = yield* decoded(schema, kept.value)
        if (Option.isNone(data)) return null
        const tags = query
          ? [Query.tagOf(query.source.definition.name), ...query.source.definition.tags(query.args)]
          : found.route.tagsOf(found.params, data.value, found.search)
        return { key, stamp: kept, tags, data: data.value }
      })

    /** Puts what the entry holds into the cache as already stale, so it is drawn at
     * once and loaded again behind it. Only where memory has nothing, and only what
     * is not older than what has been written since. */
    const seedFromEntry = Effect.fn("Router.seedFromEntry")(function*(found: Found, url: URL, entryState: unknown) {
        const kept = yield* keptData(found, url, entryState)
        if (!kept) return false
        if (!(yield* store.seed(kept.key, kept.data, kept.stamp.version, kept.stamp, kept.tags))) return false
        const own = ownState(entryState)
        const resources = found.route.resourcesOf({ data: kept.data, params: found.params, search: found.search })
        for (const [name, resource] of Object.entries(found.route.persists ? resources : {})) {
          const raw = own.resources?.[name]
          if (raw === undefined || !isRouteQuery(resource)) continue
          const schema = resource.source.definition.success
          if (raw.usableUntil === undefined && isRouteQuery(resource) && resource.source.definition.freshness === "http") continue
          const value = yield* decoded(schema, raw.value)
          if (Option.isSome(value)) {
            const resourceOptions = yield* resourceRead(found, url, name, resource)
            if (raw.key === undefined || raw.key === resourceOptions.key) {
              yield* store.seed(resourceOptions.key, value.value, raw.version, raw, resourceOptions.tags?.())
            }
          }
        }
        return true
      })

    // Drawing ---------------------------------------------------------------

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
      mine: Effect.Effect<boolean> = Effect.succeed(true),
    ) {
      const to = makePatch().screen ?? now().screen
      yield* renderer.show(
        { cause, from: now().screen, to, drawnByBrowser, source },
        Effect.flatMap(mine, (yes) => yes ? publish(makePatch()) : Effect.void),
      )
    })

    /** Draws a navigation's screen. Its `publish` comes after awaits (the screen's
     * fibers interrupted, the renderer's transition), during which a newer
     * navigation may have taken the screen: then it publishes nothing, and says so. */
    const draw = Effect.fn("Router.draw")(function*(makePatch: () => Partial<State>, request: NavigationRequest, id: NavigationId) {
      yield* FiberSet.clear(screenFibers)
      let published = false
      yield* show(
        request.initial ? "first" : "navigation",
        makePatch,
        request.drawnByBrowser,
        request.source ?? null,
        Effect.map(Ref.get(shown), (last) => (published = last === id)),
      )
      return published
    })

    // A navigation ----------------------------------------------------------

    // Navigations in the order they started. One that started earlier than the last
    // to take the screen never takes it after: a slow first load among them.
    const started = MutableRef.make(0)
    /** Numbers a navigation as it starts: the later the greater. */
    const nextNavigation = (): NavigationId => NavigationId.make(MutableRef.incrementAndGet(started))
    const shown = yield* Ref.make(0)

    /** A navigation that will never be drawn lets go of its pending and its origin. */
    const release = (id: NavigationId) =>
      publishWith(({ pending, origin }) =>
        pending?.id === id || origin?.id === id
          ? { pending: pending?.id === id ? null : pending, origin: origin?.id === id ? null : origin }
          : undefined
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
                ...(decided.inPlace ? { inPlace: true } : {}),
              }
              : decided
          ),
          Effect.tap((decided) => decided._tag === "Cancel" ? done : Effect.void),
          Effect.onError(() => done),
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
      const id = nextNavigation()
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
        const id = nextNavigation()
        return counted(decideAs(request, id)).pipe(
          Effect.onError((cause) => Effect.gen(function*() {
            const operation = operationOf(request.info)
            if (operation && !Cause.hasInterruptsOnly(cause)) yield* Deferred.failCause(operation.deferred, cause)
            yield* release(id)
            if (Cause.hasInterruptsOnly(cause)) yield* resyncLater
          })),
          Effect.tap((decided) => decided._tag === "Cancel" ? resyncLater : Effect.void),
        )
      })

    const decideAs = (request: NavigationRequest, id: NavigationId): Effect.Effect<Decision> =>
      Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
        const owner = generation
        const attempt = yield* Scope.fork(owner.scope, "sequential")
        const decision = yield* restore(owned(owner.scope,
          Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt)),
        )).pipe(Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))))
        if (decision._tag === "Cancel") {
          yield* Scope.close(attempt, Exit.interrupt())
          return decision
        }
        return {
          ...decision,
          render: owned(owner.scope, decision.render).pipe(Effect.onExit((exit) => Scope.close(attempt, exit))),
          abandon: (decision.abandon ?? Effect.void).pipe(Effect.ensuring(Scope.close(attempt, Exit.interrupt()))),
        }
      }))

    const decideAttempt = Effect.fn("Router.decideAttempt")(function*(request: NavigationRequest, id: NavigationId, attempt: Scope.Scope): Effect.fn.Return<Decision> {
        const { url } = request
        const href = address(url)
        const token = request.info.token
        const chain = yield* matchChain(routes, url)
        const found = chain?.page ?? null
        const branch = found?.invalid === null ? [...(chain?.layouts ?? []), found] : []

        const commit = (patch: Partial<State>, after?: Effect.Effect<unknown>, inPlace = false): Decision => ({
          _tag: "Commit",
          ...(inPlace ? { inPlace } : {}),
          render: Effect.gen(function*() {
            const newer = yield* Ref.modify(shown, (last) => id < last ? [true, last] as const : [false, id] as const)
            if (newer) {
              yield* release(id)
              yield* abortAttempt(request.info, href)
              return
            }
            yield* publishWith(({ origin }) => origin?.id === id ? { origin: { ...origin, phase: "committing" } } : undefined)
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
              yield* abortAttempt(request.info, href)
              return
            }
            const depth = branch.findIndex((at) => at.route.id === patch.screen?.routeId)
            const visible = branch.slice(0, depth + 1).findLast((at) => guarded.has(at))
            yield* mountBranches(visible ? branchesOf(visible) : [], id)
            // What was written to the screen's keys while the navigation waited for the
            // rest of it (a slower layout, its views) was told to no screen: it reaches
            // this one now, as any later change would.
            yield* catchUp(now().screen)
            yield* settle(request.info, Result.succeed({ _tag: "Committed", href }))
            if (after) yield* after
          }).pipe(Effect.onError((cause) => Effect.gen(function*() {
            yield* release(id).pipe(Effect.ignoreCause)
            // Surface a failed commit at its committed address. A broken
            // error view cannot prevent delivery of the original defect.
            if (found && !Cause.hasInterruptsOnly(cause) && (yield* Ref.get(shown)) === id) {
              yield* publish({ screen: { _tag: "Failed", screenId: nextScreen(), href, routeId: found.route.id,
                params: found.params, search: found.search, layouts: [], error: new LoadDefect({ routeId: found.route.id, cause }) } })
                .pipe(Effect.ignoreCause)
              yield* mountBranches([], id).pipe(Effect.ignoreCause)
            }
            const operation = operationOf(request.info)
            if (operation) {
              if (Cause.hasInterruptsOnly(cause)) yield* abortAttempt(request.info, href)
              else yield* Deferred.failCause(operation.deferred, cause)
            }
          }))),
          // The browser never commits it (aborted once its precommit handler had
          // resolved): its render never runs, and it is told here instead.
          abandon: release(id).pipe(
            Effect.ensuring(abortAttempt(request.info, href)),
            Effect.ensuring(resyncLater),
          ),
        })

        if (!found) return commit({ screen: notFound(url) })
        if (found.invalid) {
          // Drawn by the route's error view: its code is got ready first, as any screen's.
          yield* Effect.ignore(prepare({ routeIds: [found.route.id], state: "error" }))
          return commit({ screen: invalid(url, found) })
        }

        const route = found.route

        // Guards first, outermost to the page: nothing of the branch is read before they
        // let it open. A redirect leads elsewhere; a refusal is a failure of the route
        // whose guard refused, at its origin or its destination as a load's would be.
        const guardedBy = yield* guardBranch(branch, url, attempt, request.initial)
        if (guardedBy._tag === "Redirect") {
          const redirects = (request.info.redirects ?? 0) + 1
          const to = new URL(guardedBy.href, url)
          if (redirects <= MAX_REDIRECTS && address(to) !== href) {
            if (request.initial) MutableRef.set(firstRedirect, address(to))
            // The navigation that asked is told once, when the redirect's is drawn.
            const operation = operationOf(request.info)
            if (operation) {
              operation.attempt = redirects
              operation.href = address(to)
            }
            // A link (the URL has not moved) goes on to the target, leaving no entry of the
            // guarded address; Back, a reload or the first screen (it moved) replace it.
            // Made once this decision has ended (cancelled), not inside it: the history
            // starts the redirect's own decision, which would otherwise stop this one.
            const history = request.deferred ? "push" as const : "replace" as const
            const info = { token, key: request.key, redirects }
            yield* Effect.forkIn(
              Effect.andThen(Effect.yieldNow, Effect.gen(function*() {
                if (id !== MutableRef.get(started)) return yield* abortAttempt(info, address(to))
                if (changesFragment(backend.currentUrl(), to)) {
                  return yield* settle(info, yield* Effect.result(navigateFragment(to, history)))
                }
                navigateBackend(to, history, info)
                if (to.origin !== initialUrl.origin || !selectRoute(routes, to.pathname)) {
                  yield* settle(info, Result.succeed({ _tag: "DocumentLoad", href: address(to) }))
                }
              })).pipe(Effect.onError((cause) => {
                const operation = operationOf(info)
                return operation ? Deferred.failCause(operation.deferred, cause) : Effect.void
              })),
              scope,
            )
            return { _tag: "Cancel" } as const
          }
        }
        if (guardedBy._tag !== "Open") {
          // Refused, or redirects that go round: the route's failure.
          const at = guardedBy._tag === "Refused" ? branch.find((candidate) => candidate.route === guardedBy.at) ?? found : found
          const cause = guardedBy._tag === "Refused"
            ? guardedBy.cause
            : Cause.die(new RedirectLoop({ href, redirects: (request.info.redirects ?? 0) + 1 }))
          const failure = Cause.findError(cause)
          const error: LoadErrorData = Result.isSuccess(failure)
            ? new LoadFailed({ routeId: at.route.id, error: failure.success })
            : new LoadDefect({ routeId: at.route.id, cause })
          const placement = error._tag === "LoadFailed" ? at.route.placementOf(error.error) : "destination"
          if (request.deferred && placement === "origin") {
            yield* publish({ linkFailure: { href, key: request.key, error } })
            yield* settle(request.info, Result.fail(error))
            return { _tag: "Cancel" } as const
          }
          yield* Effect.ignore(prepare({ routeIds: [at.route.id], state: "error" }))
          return commit({
            screen: {
              _tag: "Failed",
              screenId: nextScreen(),
              href,
              routeId: at.route.id,
              params: at.params,
              search: at.search,
              error,
              layouts: [],
            },
          })
        }

        // Back, Forward, a reload and the first screen of a document can draw what the
        // entry kept, and load it again behind it.
        const fromEntry = !request.deferred && (yield* seedFromEntry(found, url, request.entryState))
        // A route that persists: a reload draws what is held (memory, store or entry)
        // and loads behind it, instead of waiting for the network.
        const swr = !request.deferred && route.persists && (yield* store.holds(dataKeyOf(found, url), dataCodecOf(found, url)))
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
        // Each level's resources start as soon as its own data is here.
        /** A first screen's read of what a server's render just shipped: as fresh. */
        const asShipped = (at: Found) => (result: Result.Result<CacheRead, LoadErrorData>) =>
          request.initial && Result.isSuccess(result) && result.success.source === "stale-cache" && shippedForFirst.has(dataKeyOf(at, url))
            ? Result.succeed({ ...result.success, source: "cache" as const })
            : result
        /** A first screen's read of what failed on a server's render: that failure, for
         * every level that reads it (a layout and its page under one key), on that
         * screen only: a retry or the next visit loads. */
        const orShippedFailure = (at: Found, effect: Effect.Effect<CacheRead, LoadErrorData>) => {
          const failed = request.initial ? failedForFirst.get(dataKeyOf(at, url)) : undefined
          return failed ? Effect.fail(failed) : effect
        }
        const loadChain = Effect.fn("Router.loadChain")(function*(pageForce: boolean) {
            const early: Started = new Map()
            const thenResources = (at: Found) => (result: Result.Result<CacheRead, LoadErrorData>) =>
              Result.isSuccess(result) ? startResources(at, url, result.success.data, early) : Effect.void
            const [layoutResults, loaded] = yield* Effect.all([
              Effect.forEach(
                layouts,
                // A layout under the page's own key reads it as the page does: from the store too.
                (layout) =>
                  Effect.result(orShippedFailure(layout, read(
                    layout,
                    url,
                    null,
                    request.kind === "reload" && !swr,
                    undefined,
                  ))).pipe(Effect.map(asShipped(layout)), Effect.tap(thenResources(layout))),
                { concurrency: "unbounded" },
              ),
              Effect.result(orShippedFailure(found, read(found, url, request.formData, pageForce))).pipe(Effect.map(asShipped(found)), Effect.tap(thenResources(found))),
            ], { concurrency: "unbounded" })
            const brokenAt = layoutResults.findIndex(Result.isFailure)
            const held: Array<LayoutScreen> = []
            const layoutJobs: Array<Effect.Effect<void>> = []
            for (const [i, result] of layoutResults.entries()) {
              if (Result.isFailure(result) || (brokenAt >= 0 && i >= brokenAt)) break
              const layout = layouts[i]!
              const layoutKey = dataKeyOf(layout, url)
              const owner = mountOwner(layout)
              const effects = layout.route.resourcesOf({ data: result.success.data, params: layout.params, search: layout.search })
              const resources: Record<string, ResourceState<unknown, unknown>> = {}
              for (const [name, effect] of Object.entries(effects)) {
                const read = yield* resourceRead(layout, url, name, effect)
                owner.resources.set(name, read.key)
                const kept = store.peek(read.key, read.staleMillis)
                resources[name] = kept ? { _tag: "Ready", value: kept.data } : { _tag: "Loading" }
                if ((!kept || kept.stale) && options.resources !== false) {
                  layoutJobs.push(loadResource(layout, url, null, name, effect, read, kept !== null && !early.has(read.key), early.get(read.key)))
                }
              }
              held.push({
                routeId: layout.route.id,
                key: layoutKey,
                params: layout.params,
                search: layout.search,
                data: result.success.data,
                resources,
              })
              // Loaded again behind it when stale; the cache's change reaches the layout.
              const source = result.success.source
              if (source === "stale-cache" || source === "stored") {
                layoutJobs.push(keepShown(read(layout, url, null, true)))
              }
            }
            const failure = brokenAt >= 0
              ? { at: layouts[brokenAt]!, result: layoutResults[brokenAt]! }
              : Result.isFailure(loaded)
              ? { at: found, result: loaded }
              : null
            // A no-store result has no cache notification to replay. Start each
            // resource only once its layout can receive the result.
            const startLayouts = Effect.forEach(layoutJobs, (job) => FiberSet.run(screenFibers, job), { discard: true })
            return { layoutResults, loaded, held, failure, startLayouts, early }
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
            const [{ failure, held, loaded, startLayouts, early }] = yield* Effect.all([
              loadChain(false),
              Effect.ignore(prepare({ routeIds: readyIds, state: "ready" })),
            ], { concurrency: "unbounded" })
            if (now().screen.screenId !== shown.screenId) return
            if (failure && Result.isFailure(failure.result)) {
              yield* prepareError(failure.at, held)
              const screen = failed(failure.result.failure, failure.at, held)
              yield* publishWith((state) => state.screen.screenId === shown.screenId ? { screen } : undefined)
              return yield* startLayouts
            }
            if (Result.isFailure(loaded)) return
            const ready = yield* readyScreen(found, url, loaded.success.data, held, loaded.success.keep, undefined, early)
            // The loading view goes, and the focus it held with it: the renderer moves it to the page.
            yield* show("arrived", () => ({ screen: ready.screen, source: loaded.success.source }))
            yield* startLayouts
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
            yield* settle(request.info, Result.fail(error))
            return { _tag: "Cancel" } as const
          })
        // Start the data read before an immediately rejected import can cancel its waiter.
        const loadingData = yield* Effect.forkChild(loadChain(force), { startImmediately: true })
        const preparing = yield* Effect.forkChild(prepare({ routeIds: readyIds, state: "ready" }))
        // A navigation that can still be held cannot commit without its views: if they
        // fail first, it fails at its origin then, without waiting for its data, whose
        // load goes on into the store. Whichever fails first is the one told.
        const viewFailed = Fiber.join(preparing).pipe(
          Effect.matchEffect({ onFailure: (error) => Effect.succeed(error), onSuccess: () => Effect.never }),
        )
        const first = request.deferred
          ? yield* Effect.raceFirst(Effect.map(Fiber.join(loadingData), Result.succeed), Effect.map(viewFailed, Result.fail))
          : Result.succeed(yield* Fiber.join(loadingData))
        if (Result.isFailure(first)) return yield* failAtOrigin(first.failure)
        const { failure, held, layoutResults, loaded, startLayouts, early } = first.success
        if (failure && Result.isFailure(failure.result)) {
          const error = failure.result.failure
          const placement = error._tag === "LoadFailed" ? failure.at.route.placementOf(error.error) : "destination"
          if (request.deferred && placement === "origin") return yield* failAtOrigin(error)
          yield* prepareError(failure.at, held)
          return commit({ screen: failed(error, failure.at, held) }, startLayouts)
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
        // Only its query changed, on the same route, data and layouts: the screen on
        // display is updated in place, as a change to its data would be. It keeps its
        // id, so a renderer draws nothing anew, moves no focus and keeps the scroll.
        const shownNow = now().screen
        const inPlace = request.kind !== "reload" && shownNow._tag === "Ready" && shownNow.routeId === route.id &&
          shownNow.key === dataKeyOf(found, url) && pathOf(shownNow.href) !== pathOf(href) &&
          new URL(shownNow.href, url).pathname === url.pathname &&
          shownNow.layouts.map((layout) => layout.key).join("\n") === held.map((layout) => layout.key).join("\n")
        const ready = yield* readyScreen(found, url, data, held, loaded.success.keep, inPlace ? shownNow.screenId : undefined, early)
        return commit(
          { screen: ready.screen, source },
          Effect.andThen(startLayouts, Effect.andThen(ready.start, again ? revalidate(found, url, ready.screen.screenId) : Effect.void)),
          inPlace,
        )
      })

    // A key written anywhere (a load, a revalidation, a change the app made) reaches
    // the screen that shows it, in place.
    const onChange = Effect.fn("Router.onChange")(function*(key: string) {
      const held = store.peek(key, Infinity)
      if (!held) return
      const updates: Array<Effect.Effect<void>> = []
      const refresh = (part: LayoutScreen | ReadyData, url: URL, screenId: ScreenId | null) => {
        const owner = mounted.get(part.params)
        const resources = { ...part.resources }
        let changed = false
        for (const [name, entry] of owner?.resources ?? []) {
          const previous = resources[name]
          if (entry !== key || (previous?._tag === "Ready" && previous.value === held.data)) continue
          resources[name] = { _tag: "Ready", value: held.data }
          changed = true
        }
        if (part.key === key && !Object.is(part.data, held.data)) {
          const updated = { ...part, data: held.data, resources }
          updates.push(reconcileResources(updated, url, screenId, false))
          return { data: held.data, resources }
        }
        return changed ? { resources } : undefined
      }
      yield* publishWith(({ screen }) => {
        if (screen._tag !== "Ready" && screen._tag !== "Failed") return undefined
        const url = new URL(screen.href, backend.currentUrl())
        let layoutsChanged = false
        const layouts = screen.layouts.map((layout) => {
          const patch = refresh(layout, url, null)
          if (!patch) return layout
          layoutsChanged = true
          return { ...layout, ...patch }
        })
        const page = screen._tag === "Ready" ? refresh(screen, url, screen.screenId) : undefined
        return page || layoutsChanged ? { screen: { ...screen, ...page, layouts } } : undefined
      })
      yield* Effect.forEach(updates, (job) => FiberSet.run(screenFibers, job), { discard: true })
    })
    /** Tells a screen just committed of what its keys hold now: its data, its layouts'
     * and its resources'. A key that did not change since it was read changes nothing. */
    const catchUp = (screen: ScreenData) => {
      if (screen._tag !== "Ready" && screen._tag !== "Failed") return Effect.void
      const parts = [...(screen._tag === "Ready" ? [screen] : []), ...screen.layouts]
      const keys = new Set(parts.flatMap((part) => [part.key, ...(mounted.get(part.params)?.resources.values() ?? [])]))
      return Effect.forEach(keys, (key) => onChange(key), { discard: true })
    }
    const changes = yield* store.changes
    yield* Effect.forkIn(detached(Effect.forever(Effect.flatMap(PubSub.take(changes), (key) => onChange(key).pipe(Effect.catchCause(reportDrawFailure))))), scope)
    // A key made old by anyone (a query's `invalidate`): what the screen shows of it
    // loads again now, behind it, and its change reaches the screen in place.
    const visibleKey = (key: string) => {
      const screen = now().screen
      const parts = [...(screen._tag === "Ready" ? [screen] : []), ...layoutsOf(screen)]
      return parts.some((part) => part.key === key ||
        Array.from(mounted.get(part.params)?.resources.values() ?? []).includes(key))
    }
    yield* store.retainWhile(visibleKey)
    const expirations = yield* store.expirations
    yield* Effect.forkIn(
      detached(Effect.forever(Effect.flatMap(PubSub.take(expirations), (key) =>
        Effect.suspend(() => visibleKey(key) ? Effect.asVoid(Effect.forkIn(refreshBehind, generation.scope)) : Effect.void).pipe(
          // The loop outlives one key's failure: the next key made old is still followed.
          Effect.catchCause(reportBackground("A key made old could not be loaded again")),
        )))),
      scope,
    )

    // Actions -----------------------------------------------------------------

    const mutations = yield* Ref.make(0)
    const actionFibers = yield* FiberSet.make<unknown, unknown>()
    const runAction_ = yield* detached(FiberSet.runtime(actionFibers)<never>())

    /** Whether a route of the address's chain has an action of this name: what the
     * browser's form is claimed by, before any params are decoded. */
    const hasAction = (url: URL, intent: string) => {
      const chain = selectRoute(routes, url.pathname)
      return chain !== null && [chain.page, ...chain.layouts].some(({ route }) => intent in route.actionsOf)
    }

    /** The route of the chain that has an action of this name, with its params decoded:
     * the only one, since a branch declares an intent once (`InvalidRoutes`). */
    const actionAt = Effect.fnUntraced(function*(url: URL, intent: string) {
      const chain = yield* matchChain(routes, url)
      const page = chain?.page
      if (!chain || !page || page.invalid !== null) return null
      const branch = [...chain.layouts, page]
      for (let index = branch.length - 1; index >= 0; index--) {
        const at = branch[index]!
        const declared = at.route.actionsOf[intent]
        if (declared) return { at, action: runnable<ServicesOf<Rt>>(declared), branch: branch.slice(0, index + 1) }
      }
      return null
    })

    const setRun = (id: string, run: ActionRunData) => publishWith(({ actions }) => ({ actions: { ...actions, [id]: run } }))

    /** Loads again what is on screen, behind what it shows: after a change, so the
     * page and its layouts show what the server now has, even where nothing named it. */
    const refreshScreen = Effect.fn("Router.refreshScreen")(function*() {
      const screen = now().screen
      if (screen._tag !== "Ready" && screen._tag !== "Failed") return
      const url = new URL(screen.href, backend.currentUrl())
      const parts = [...screen.layouts, ...(screen._tag === "Ready" ? [screen] : [])]
      const byKey = new Map<string, Found>()
      for (const part of parts) {
        const owner = mounted.get(part.params)
        if (owner?.generation === generation) byKey.set(part.key, owner.found)
      }
      yield* Effect.forEach(
        byKey.values(),
        (at) =>
          read(at, url, null, true).pipe(
            // The entry's snapshot follows, so a reload draws what the server said.
            Effect.tap(({ data, keep }) => persistData(at, url, screen.screenId, dataKeyOf(at, url), data, keep)),
            keepShown,
          ),
        { concurrency: "unbounded", discard: true },
      )
      yield* refreshResources()
    })
    /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
    const refreshBehind = Effect.suspend(refreshScreen).pipe(Effect.catchCause(reportBackground("The screen could not be loaded again")))

    // The runs that may still be told, of each intent on each page (by its actionKey)
    // and of each source: the latest one not interrupted is the one shown. An older
    // one settling never speaks for a newer one still running; a newer one
    // interrupted gives the word back to the one before it. A run that settles lets
    // go of those before it, which nothing can bring back any more.
    type Told = Map<RunId, ActionRunData>
    const byIntent = new Map<string, Told>()
    const bySource = new Map<unknown, Told>()
    const latestOf = (runs: Told | undefined): ActionRunData | null => {
      let latest: ActionRunData | null = null
      for (const run of runs?.values() ?? []) if (!latest || run.id > latest.id) latest = run
      return latest
    }
    const tellIn = <K>(groups: Map<K, Told>, group: K, run: ActionRunData) => {
      const runs = groups.get(group) ?? new Map<RunId, ActionRunData>()
      runs.set(run.id, run)
      if (run.status !== "pending") for (const id of runs.keys()) if (id < run.id) runs.delete(id)
      groups.set(group, runs)
      return latestOf(runs)
    }
    const untellIn = <K>(groups: Map<K, Told>, group: K, id: RunId) => {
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
    const showIntent = (actionKey: string, run: ActionRunData | null) => {
      if (run) return setRun(actionKey, { ...run, source: null })
      return publishWith(({ actions }) => {
        if (!(actionKey in actions)) return undefined
        const { [actionKey]: _, ...rest } = actions
        return { actions: rest }
      })
    }
    /** A source's run in `runs`: its latest that may be told, or none. */
    // A run is stored as the schema has it; the state reads it typed by the routes.
    const showSource = (source: unknown, run: ActionRunData | null) =>
      publishWith((state) => {
        const runs: ReadonlyArray<ActionRun<unknown>> = state.runs
        const at = runs.findIndex((other) => other.source === source)
        if (run === null) return at >= 0 ? { runs: runs.filter((_, i) => i !== at) } : undefined
        if (at >= 0 && runs[at] === run) return undefined
        return { runs: at >= 0 ? runs.map((other, i) => i === at ? run : other) : [...runs, run] }
      }).pipe(Effect.withSpan("Router.showSource"))

    const performAction = Effect.fn("Router.performAction")(function*(
      actionScope: Scope.Scope,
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
        const actionKey = actionKeyOf(url, intent)
        const id = RunId.make(yield* Ref.updateAndGet(mutations, (n) => n + 1))
        // The form's text fields, but the intent: what the action's own schema decodes.
        // Only text fields are taken, so they always decode: a failure here is a bug.
        const fields: FormFieldsType = yield* Schema.decodeUnknownEffect(FormFields)(
          Object.fromEntries([...formData].filter(([name, value]) => name !== "intent" && typeof value === "string")),
        ).pipe(Effect.orDie)
        const say = (status: ActionRunData["status"], error: ActionErrorData | null) => {
          const run: ActionRunData = { id, routeId: at.route.id, source, intent, href, status, input: fields, error }
          return Effect.andThen(
            // The page's summary of the intent holds no element: only `runs` does, and
            // lets it go with its screen.
            Effect.suspend(() => showIntent(actionKey, tellIn(byIntent, actionKey, { ...run, source: null }))),
            Effect.suspend(() => source === null || source === undefined ? Effect.void : showSource(source, tellIn(bySource, source, run))),
          )
        }
        const fail = (error: ActionErrorData) => Effect.andThen(say("error", error), Effect.fail(error))
        const key = dataKeyOf(at, url)
        // The optimistic change, once it is shown: what an interruption takes back.
        let patched = false
        // An interrupted action is no failure of the app's: this run's change is taken
        // back, and it is no longer pending, as if it had never been sent. It covers the
        // whole life of the run from its pending on, its input's decoding included.
        const actionGeneration = generation
        const forget = Effect.gen(function*() {
          if (generation !== actionGeneration) return
          if (patched) yield* store.unpatch(key, id)
          if (source !== null && source !== undefined) yield* showSource(source, untellIn(bySource, source, id))
          yield* showIntent(actionKey, untellIn(byIntent, actionKey, id))
        })

        const sent = Effect.gen(function*() {
          yield* say("pending", null)
          // The guards of its route's branch first, as a navigation to it would run them:
          // an action sent straight to a guarded address is refused, or led elsewhere,
          // before its input is read or its effect runs.
          const guardedBy = yield* guardBranch(found.branch, url, actionScope)
          if (guardedBy._tag === "Redirect") {
            yield* Effect.forkIn(
              Effect.sync(() => backend.navigate(new URL(guardedBy.href, url).href, { history: "push", info: { redirects: 1 } })),
              scope,
            )
            return yield* fail(new ActionRedirected({ intent, href: guardedBy.href }))
          }
          if (guardedBy._tag === "Refused") {
            const failure = Cause.findError(guardedBy.cause)
            return yield* fail(
              Result.isSuccess(failure)
                ? new ActionGuardFailed({ intent, routeId: guardedBy.at.id, error: failure.success })
                : new ActionDefect({ intent, cause: guardedBy.cause }),
            )
          }
          // The action's schema may be asynchronous, and needs no services.
          const input = action.input
            ? yield* Schema.decodeUnknownEffect(action.input, { errors: "all" })(fields).pipe(
              Effect.catch((error) => fail(new InvalidActionInput({ intent, issue: error.message, issues: validationIssues(error.issue) }))),
            )
            : fields

          // Shown at once, on every screen with this key, and taken back alone if it fails
          // or is interrupted. Only over a value memory holds: a relative change applied
          // to a value not loaded yet could count twice once the load brings it.
          if (action.optimistic) {
            const change = (data: unknown) => action.optimistic!({ input, data })
            patched = yield* store.patch(key, id, change)
          }
          // The action's own effect, with what it needs: the services of the routes.
          const made: Effect.Effect<unknown, unknown, ServicesOf<Rt>> = Effect.suspend(() =>
            action.run({ input, params: at.params, search: at.search, formData })
          )
          // With what its branch's guards gave over the app's services, in a scope of its
          // own: what the action acquires is released when it ends.
          const exit = yield* Effect.exit(Effect.scoped(
            made.pipe(Effect.provide(unsafeCoerce<Context.Context<ServicesOf<Rt>>>(guardedBy.context))),
          ))

          if (exit._tag === "Failure") {
            // Interrupted from within (the action's own effect stopped itself): the same.
            if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt
            if (patched) {
              patched = false
              yield* store.unpatch(key, id)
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
            yield* store.keep(key, id)
          }
          const named = action.invalidates?.({ input, params: at.params, search: at.search, result: exit.value }) ?? []
          const shownNow = now().screen
          const onScreen = new Set(layoutsOf(shownNow).map((layout) => layout.key))
          if (shownNow._tag === "Ready") onScreen.add(shownNow.key)
          yield* store.expire(named.filter((name) => !onScreen.has(name)))
          yield* say("done", null)
          yield* Effect.forkIn(refreshBehind, generation.scope)
          return exit.value
        })
        return yield* sent.pipe(Effect.onInterrupt(() => forget))
      })

    const runAction = (url: URL, intent: string, form: FormData, route?: AnyRoute, source?: unknown) =>
      Effect.suspend(() => {
        const owner = generation
        return owned(owner.scope, Effect.andThen(Deferred.await(owner.ready),
          Effect.scopedWith((actionScope) => performAction(actionScope, url, intent, form, route, source))))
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
        if (token) fork(abortAttempt(request.info, address(request.url)))
      },
    })

    // The first screen of the document. With data its entry kept (a reload, a
    // traversal into a fresh document) that is drawn at once and loaded again
    // behind it, so the router waits for it here: nothing reaches the network.
    // With nothing kept (an address typed or followed from elsewhere) the router
    // starts on the Loading screen, which an outlet draws as the route's
    // loadingView, and the data replaces it when it comes.
    // Numbered now, before anything else can start: whatever comes after it is newer.
    // What a server's render shipped for the first screen: each entry its layouts and
    // page read, decoded with its own query, goes in the store as the network's answer.
    // One of another key, query or shape is left out, and loaded as it would be.
    // Shipped for another session (the page was rendered for Alice, Bob is here now): left out.
    if (options.hydrate?.entries.length && options.hydrate.identity === MutableRef.get(identity)) {
      const chain = yield* matchChain(routes, initialUrl)
      const reads = chain && chain.page.invalid === null ? [...chain.layouts, chain.page] : []
      for (const at of reads) {
        const query = queryAt(at, initialUrl)
        if (!query) continue
        const key = dataKeyOf(at, initialUrl)
        const entry = options.hydrate.entries.find((shipped) => shipped.key === key && shipped.query === query.source.definition.name)
        const schema = query.source.definition.success
        if (entry?.result._tag === "Defect") {
          failedForFirst.set(key, new LoadDefect({ routeId: at.route.id, cause: Cause.die("The server could not load this screen.") }))
          continue
        }
        if (entry?.result._tag === "Failure") {
          const error = yield* decoded(Schema.toCodecJson(query.source.definition.error), entry.result.error)
          if (Option.isSome(error)) failedForFirst.set(key, new LoadFailed({ routeId: at.route.id, error: error.value }))
          continue
        }
        if (entry?.result._tag !== "Success") continue
        const value = yield* decoded(Schema.toCodecJson(schema), entry.result.value)
        if (Option.isNone(value)) continue
        // With the timing the server's answer had (an HTTP max-age, say), not the query's default.
        const tags = [Query.tagOf(query.source.definition.name), ...query.source.definition.tags(query.args)]
        yield* store.adopt(key, value.value, { lifetime: entry.lifetime, schema, tags })
        yield* builtFromShipped(key, entry)
        shippedForFirst.add(key)
        // Its resources that are queries, shipped fresh with it: adopted too.
        for (const resource of Object.values(at.route.resourcesOf({ data: value.value, params: at.params, search: at.search }))) {
          if (!isRouteQuery(resource)) continue
          const resourceKey = Option.getOrNull(yield* Effect.option(Query.entryKey(resource.source.definition, resource.args)))
          const shipped = options.hydrate.entries.find((one) => one.key === resourceKey)
          if (resourceKey === null || shipped?.result._tag !== "Success") continue
          const resourceValue = yield* decoded(Schema.toCodecJson(resource.source.definition.success), shipped.result.value)
          if (Option.isSome(resourceValue)) {
            yield* store.adopt(resourceKey, resourceValue.value, { lifetime: shipped.lifetime, schema: resource.source.definition.success, tags: [Query.tagOf(resource.source.definition.name), ...resource.source.definition.tags(resource.args)] })
            yield* builtFromShipped(resourceKey, shipped)
          }
        }
      }
    }
    // What the server is still loading for the first screen: reserved, and each taken
    // as it arrives in the same response, from its render and its session only.
    if (options.hydrate && options.hydrate.identity === MutableRef.get(identity) && options.hydrate.pending?.length) {
      const render = options.hydrate.render
      for (const { key } of options.hydrate.pending) {
        reserved.set(key, { arrived: yield* Deferred.make<ShippedEntry | null>(), version: yield* store.version(key) })
      }
      const take = (late: LateEntry) =>
        Effect.suspend(() => {
          const reservation = reserved.get(late.entry.key)
          if (!reservation || late.render !== render || late.identity !== MutableRef.get(identity)) return Effect.void
          return Effect.asVoid(Deferred.succeed(reservation.arrived, late.entry))
        })
      // Once the response has ended (or was cut, or this session is no longer the one it
      // was for), what never came is released, and loaded as any other.
      const release = Effect.forEach(reserved.values(), (reservation) => Deferred.succeed(reservation.arrived, null), { discard: true })
      yield* Effect.forkIn(
        detached(Stream.runForEach(options.hydrate.late ?? Stream.empty, take).pipe(Effect.ignoreCause, Effect.ensuring(release))),
        scope,
      )
    }

    const firstId = nextNavigation()
    const firstDrawn = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Deferred.interrupt(firstDrawn))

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
      Effect.onExit((exit) => Deferred.done(firstDrawn, exit)),
    )
    const firstFound = yield* match(routes, initialUrl)
    // Kept: in the entry, or in the store's storage (a reload over sessionStorage
    // or localStorage). Either is drawn without the network, so it is waited for.
    const kept = firstFound !== null && firstFound.invalid === null && (
      (yield* keptData(firstFound, initialUrl, backend.currentState())) !== null ||
      // Its failure, shipped by a server's render: drawn without the network too.
      failedForFirst.has(dataKeyOf(firstFound, initialUrl)) ||
      // In the store already (hydrated from a server's render), or in its storage.
      (firstFound.route.persists || queryAt(firstFound, initialUrl) !== null) &&
        (yield* store.holds(dataKeyOf(firstFound, initialUrl), dataCodecOf(firstFound, initialUrl)))
    )
    if (kept) yield* first
    // Not waited for: it outlives the span the router is made under.
    else yield* Effect.forkIn(detached(first), scope)

    // Another session (Bob where Alice was, without a navigation): nothing of Alice's is
    // shown a moment longer. The store moves to Bob's (her loads under way interrupted,
    // so a late answer is never written), the screen of the address goes to its loading
    // state at once, and is decided again for Bob, as a reload would.
    const onIdentity = Effect.fn("Router.onIdentity")(function*(next: string) {
      if (next === MutableRef.get(identity)) return
      MutableRef.set(identity, next)
      // What guards let open was for the session before: they run again. What a
      // server's render was still sending was for it too: released, never adopted.
      const previous = generation
      generation = yield* newGeneration
      const nextGeneration = generation
      byIntent.clear()
      bySource.clear()
      const current = now().screen
      const clean = current._tag === "Ready" || current._tag === "Failed"
        ? { _tag: "Loading" as const, screenId: nextScreen(), href: current.href, routeId: current.routeId, params: current.params, search: current.search }
        : current
      yield* publish({ screen: clean, actions: {}, runs: [], pending: null, origin: null, linkFailure: null })
        .pipe(Effect.catchCause(reportDrawFailure))
      yield* Scope.close(previous.scope, Exit.interrupt())
      yield* Effect.forEach(reserved.values(), (reservation) => Deferred.succeed(reservation.arrived, null), { discard: true })
      yield* FiberSet.clear(screenFibers)
      reserved.clear()
      yield* store.rotate(next)
      yield* Deferred.succeed(nextGeneration.ready, undefined)
      const url = backend.currentUrl()
      const id = nextNavigation()
      yield* Effect.forkIn(counted(decideAs({
        url,
        kind: "reload",
        deferred: false,
        formData: null,
        info: {},
        key: null,
        entryState: backend.currentState(),
        drawnByBrowser: false,
      }, id)).pipe(Effect.flatMap((decided) => decided._tag === "Commit" ? decided.render : Effect.void)), nextGeneration.scope)
    })
    // One change that fails is logged, and the next one is still followed. So is the
    // end of the app's own stream, were it to break: nobody waits for this fiber.
    yield* Effect.forkIn(
      detached(Stream.runForEach(session.changes, (next) =>
        onIdentity(next).pipe(Effect.catchCause(reportBackground("The router could not move to the session's new identity")))).pipe(
          Effect.catchCause(reportBackground("The session's identity is no longer followed")),
        )),
      scope,
    )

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
      subscribe: (drawer, options) => {
        const draw = (state: State) => drawer(typed(state))
        drawers.set(draw, options?.render === true)
        return () => drawers.delete(draw)
      },
      navigate: Effect.fn("Router.navigate")(function*(raw: string, { history = "push", key }: {
        readonly key?: string
        readonly history?: "push" | "replace"
      } = {}) {
          const url = new URL(raw, backend.currentUrl())
          const href = address(url)
          if (scope.state._tag === "Closed") return yield* new NavigationAborted({ href })
          const here = backend.currentUrl()
          if (changesFragment(here, url)) return yield* navigateFragment(url, history)
          if (url.origin !== initialUrl.origin || !selectRoute(routes, url.pathname)) {
            backend.navigate(url.href, { history, info: {} })
            return { _tag: "DocumentLoad", href } as const
          }
          const token = `navigation:${MutableRef.incrementAndGet(tokenCount)}`
          const deferred = yield* Deferred.make<Committed | DocumentLoad, NavigationAborted | OriginErrorData>()
          MutableHashMap.set(tokens, token, { deferred, href, attempt: 0 })
          return yield* Effect.suspend(() => {
            navigateBackend(url, history, { token, key: key ?? null })
            return Deferred.await(deferred)
          }).pipe(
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
        drawers.set(drawer, false)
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
      redirected: () => MutableRef.get(firstRedirect),
      forScreen: (effect) => FiberSet.run(screenFibers, effect),
    }
    return router
  }).pipe(Effect.withSpan("Router.make"))

export const Router = { make }
