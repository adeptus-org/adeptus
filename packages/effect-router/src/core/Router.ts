import {
  Array as Arr,
  Boolean as Bool,
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Equal,
  Exit,
  Fiber,
  FiberSet,
  Iterable,
  Layer,
  Match as Matching,
  MutableHashMap,
  MutableRef,
  Option,
  Order,
  Predicate,
  PubSub,
  Record as Rec,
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
import type { InitialDatum, ReceivedLate, ShippedEntry } from "./ServerPayload"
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
  ResourceNotAQuery,
  RouteNotFound,
  ViewUnavailable,
  InvalidSearch,
  ActionError,
  LoadError,
} from "./errors"
import { changesFragment, Navigation } from "../navigation/Navigation"
import type { Commit, Decision, NavigationRequest, RouterInfo } from "../navigation/Navigation"
import { Renderer } from "./Renderer"
import type { Cause as ShowCause, Target } from "./Renderer"
import { CurrentTree, FormFields, isDecoded, match, matchChain, rank, ResourceState, runGuards, runLoader, runnable, selectRoute, sharedIntents, Values } from "./Route"
import type { Chain, DecodedMatch, ErrorPlacement, GuardedRoute, InvalidMatch, LoadContext, Resource, } from "./Route"
import { isRouteQuery } from "./RouteQuery"
import type { AnyRouteQuery } from "./RouteQuery"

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
  AsLayout,
  MountedRoute,
  RouteTree,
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

/** The routes of the tree that are layouts, as its tree marks them (`AsLayout`): any
 * of them for a router typed by its routes alone. */
export type LayoutsOf<Rt> = [Extract<Rt, { readonly "~layout": true }>] extends [never] ? Rt
  : Extract<Rt, { readonly "~layout": true }>

/** A layout of the tree on screen: typed by its route, or erased for a router of
 * any routes (`AnyRoute`, which says nothing of its types). */
type LayoutEntry<All> = [All] extends [{ readonly "~types": unknown }] ? LayoutScreenOf<LayoutsOf<All>> : LayoutScreen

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

/** A route's screen whose load failed at the destination, or whose views could not
 * be had by a navigation that could not wait at its origin (Back, a reload, an
 * `immediate` commit): a Ready screen always has its data and its views. */
export const FailedScreen = Schema.TaggedStruct("Failed", {
  ...screen,
  routeId: RouteId,
  params: Values,
  search: Values,
  error: Schema.Union([LoadError, ViewUnavailable]),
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
      readonly error: LoadError<ErrorOf<Rt>> | ViewUnavailable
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
  id: Schema.optional(NavigationId),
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

/** How a link to an address is doing: nothing under way, loading, or failed at its
 * origin, with what it failed with. */
export const LinkState = Schema.Union([
  Schema.TaggedStruct("Idle", { href: Schema.String }),
  Schema.TaggedStruct("Loading", { href: Schema.String }),
  Schema.TaggedStruct("Failed", { href: Schema.String, error: OriginError }),
]).pipe(Schema.toTaggedUnion("_tag"))
type LinkStateData = typeof LinkState.Type
/** The schema's type, with the routes' own load errors. */
export type LinkState<E> =
  | Exclude<LinkStateData, { readonly _tag: "Failed" }>
  | Typed<Extract<LinkStateData, { readonly _tag: "Failed" }>, { readonly error: OriginError<E> }>

export const Committed = Schema.TaggedStruct("Committed", { href: Schema.String })
export type Committed = typeof Committed.Type

/** The address is not the router's: the browser loads it as a document. */
export const DocumentLoad = Schema.TaggedStruct("DocumentLoad", { href: Schema.String })
export type DocumentLoad = typeof DocumentLoad.Type

export interface RouterOptions<Rt extends AnyRoute = AnyRoute, Services = unknown, Reads = unknown, Layouts extends AnyRoute = AnyRoute> {
  /** The app's routes, each at its path (`Route.tree`). */
  readonly routes: RouteTree<Rt, Services, Reads, Layouts>
  /** Whether a screen's resources are delivered to it. Defaults to true; a server
   * that renders the first screen leaves them to the client, and only starts those
   * that are queries, into its store, as soon as their route's data is here. */
  readonly resources?: boolean
  /** Told of each resource's load started before its screen commits, with its answer:
   * a server ships that answer instead of loading it again. */
  readonly onResourceStarted?: (key: string, answer: Effect.Effect<CacheRead, LoadErrorData>) => void
  /** Contexts already acquired by the server for this request's initial branch. */
  readonly initialGuards?: ReadonlyMap<MountedRoute, Context.Context<never>>
  /** Told, as a Ready screen is decided, of the read each of its levels was drawn with
   * (outermost first): a server ships the `no-store` ones the screen it drew read. */
  readonly onScreenReads?: (screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void
  /** Entries a server's render shipped (`ServerPayload.entries`): those the first
   * screen reads are put in the store as answers of the network, before it is
   * decided, so it is drawn from them at once. */
  readonly hydrate?: {
    readonly identity: string
    readonly entries: ReadonlyArray<ShippedEntry>
    /** When the page received them, by the clock the router runs on: their lifetimes
     * count from then, not from when the router starts. From the start without it. */
    readonly receivedAt?: number
    /** The render they came from: a late entry of another is never adopted. */
    readonly render?: string
    /** Entries the server is still loading, sent later in `late`: the screen waits for
     * them instead of asking for them, until `late` ends. */
    readonly pending?: ReadonlyArray<{ readonly key: string; readonly query: string }>
    /** Each with when it arrived, if the page said: from when the router took it otherwise. */
    readonly late?: Stream.Stream<ReceivedLate>
    /** The `no-store` answers the server drew the first screen with
     * (`ServerPayload.initialData`): each answers its key for the first decision only,
     * for every level that reads it, and is never kept (not in the store, its storage
     * or the history entry). One that does not decode is loaded as any other. */
    readonly initialData?: ReadonlyArray<InitialDatum>
  }
}

/** The read a level of a Ready screen was drawn with: its key, its value, and whether
 * anybody may keep it (false for a `no-store` answer). */
export interface LevelRead {
  readonly routeId: RouteId
  readonly key: string
  readonly data: unknown
  readonly keep: boolean
}

export interface Router<Rt extends AnyRoute> {
  /** The tree it was made from: what matches and links its addresses. */
  readonly tree: RouteTree<Rt, unknown, unknown, AnyRoute>
  readonly state: SubscriptionRef.SubscriptionRef<RouterState<Rt>>
  readonly changes: Stream.Stream<RouterState<Rt>>
  /** The state now, for a renderer that has to draw inside the commit. */
  readonly snapshot: () => RouterState<Rt>
  /** Called synchronously on every change: a renderer that draws inside the commit
   * (its history may need the screen drawn before the commit ends) cannot wait for
   * a fiber. */
  readonly subscribe: (listener: (state: RouterState<Rt>) => void, options?: {
    /** A renderer's synchronous drawing is part of a successful commit. */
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
type LoadingData = typeof LoadingScreen.Type
type ActionRunData = typeof ActionRun.Type
type LoadErrorData = typeof LoadError.Type
type OriginErrorData = typeof OriginError.Type
type ActionErrorData = typeof ActionError.Type
type ResourceShown = typeof ResourceData.Type
/** A match the router loads: one whose address decoded. */
type Found = DecodedMatch
/** A part of a screen that holds data of its own: a layout, or the page. */
type Part = LayoutScreen | ReadyData

const STATE_KEY = "effect-router"
/** How many redirects in a row a navigation follows before it is a failure. */
const MAX_REDIRECTS = 5

const address = (url: URL) => url.pathname + url.search + url.hash
/** An address without its fragment, as screens are told apart. */
const pathOf = (href: string) => href.split("#")[0]!
const dataKeyOf = (found: Found, url: URL) => found.route.keyOf(found.params, url, found.search)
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
type Snapshot = typeof Snapshot.Type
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

/** What a resource a server's render was still sending came as: it never came (or
 * was never reserved), so it is loaded as any other; it was adopted in the store, so
 * it is read there and nothing loads behind it; or its failure, as the query types it. */
const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Adopted", {}),
  Schema.TaggedStruct("Failed", { error: LoadError }),
]).pipe(Schema.toTaggedUnion("_tag"))
type Arrival = typeof Arrival.Type
const missing: Arrival = { _tag: "Missing" }
const adopted: Arrival = { _tag: "Adopted" }

const cancel: Decision = { _tag: "Cancel" }

/** The page of a screen that has its data. */
const pageOf = (screen: ScreenData): Option.Option<ReadyData> => Option.liftPredicate(screen, Screen.guards.Ready)
/** The screens that have layouts: those whose layouts loaded (see `layoutsOf`). */
const hasLayouts = Screen.isAnyOf(["Ready", "Failed"])
const isScreen = (screenId: ScreenId) => (screen: ScreenData) => screen.screenId === screenId

/** The page on display, if it is still this one: this screen, drawn for this match. */
const shownPage = (screen: ScreenData, found: Found, screenId: ScreenId): Option.Option<ReadyData> =>
  Option.filter(pageOf(screen), (page) => page.screenId === screenId && page.params === found.params)

/** The part of a screen a match draws: its page (of this screen's id) when one is
 * named, or else the layout of its params. None if the screen does not show it. */
const partAt = (screen: ScreenData, found: Found, page: Option.Option<ScreenId>): Option.Option<Part> =>
  Option.match(page, {
    onSome: (screenId): Option.Option<Part> => shownPage(screen, found, screenId),
    onNone: () => Arr.findFirst(layoutsOf(screen), (layout) => layout.params === found.params),
  })

/** The screen with that part changed. None if the screen does not show it. */
const withPart = (
  screen: ScreenData,
  found: Found,
  page: Option.Option<ScreenId>,
  change: <P extends Part>(part: P) => P,
): Option.Option<ScreenData> =>
  Option.match(page, {
    onSome: (screenId): Option.Option<ScreenData> => Option.map(shownPage(screen, found, screenId), change),
    onNone: () =>
      Option.map(
        Option.filter(Option.liftPredicate(screen, hasLayouts), (screen) => screen.layouts.some((layout) => layout.params === found.params)),
        (screen) => ({
          ...screen,
          layouts: screen.layouts.map((layout) => Bool.match(layout.params === found.params, { onTrue: () => change(layout), onFalse: () => layout })),
        }),
      ),
  })

/** A resource's state from what memory holds of it. */
const shownAs = (held: Option.Option<{ readonly data: unknown }>): ResourceShown =>
  Option.match(held, {
    onNone: (): ResourceShown => ({ _tag: "Loading" }),
    onSome: (held): ResourceShown => ({ _tag: "Ready", value: held.data }),
  })

/** Whether memory holds something of a key that is not past its time. */
const isFresh = (held: Option.Option<{ readonly stale: boolean }>) => Option.exists(held, (held) => !held.stale)

/** Whether data read from a source is loaded again behind what it draws. */
const loadedAgain: { readonly [S in Source]: boolean } = {
  network: false,
  cache: false,
  "stale-cache": true,
  stored: true,
  persisted: true,
}


/** A load's failure as its route's typed load error: the error its loader failed
 * with, or the defect it died of. */
const loadErrorOf = (routeId: RouteId, cause: Cause.Cause<unknown>): LoadErrorData =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (error): LoadErrorData => new LoadFailed({ routeId, error }),
    onNone: (): LoadErrorData => new LoadDefect({ routeId, cause }),
  })

/** Where a route's failure is drawn: where the route says for an error of its own,
 * at the origin for views that could not be had, at the destination for a defect. */
const placementOf = (at: Found, error: OriginErrorData): ErrorPlacement =>
  Matching.value(error).pipe(
    Matching.tag("LoadFailed", (failed) => at.route.placementOf(failed.error)),
    Matching.tag("ViewUnavailable", (): ErrorPlacement => "origin"),
    Matching.orElse((): ErrorPlacement => "destination"),
  )

/** What a query's entry answers to besides its key: the query, and its own tags. */
const queryTags = (asked: AnyRouteQuery): ReadonlyArray<string> =>
  [Query.tagOf(asked.source.definition.name), ...asked.source.definition.tags(asked.args)]

/** Whether a server may ship a resource: a query, and none whose schemas hold a secret. */
const shippable = (resource: Resource) =>
  Option.exists(Option.liftPredicate(resource, isRouteQuery), ({ source: { definition } }) =>
    ![definition.args, definition.success, definition.error].some(holdsRedacted))

/** What a navigation's pending or origin is once this navigation lets go of its own. */
const others = <A extends { readonly id?: number | undefined }>(held: A | null, id: NavigationId): A | null =>
  Option.getOrNull(Option.filter(Option.fromNullOr(held), (held) => held.id !== id))

/** The intent a posted form names, if it names one. */
const intentOf = (formData: FormData): Option.Option<string> => Option.liftPredicate(formData.get("intent"), Predicate.isString)

/** The levels of a chain that load, outermost first: none if its page's address does not decode. */
const branchOf = (chain: Chain): Option.Option<ReadonlyArray<Found>> =>
  Option.map(Option.liftPredicate(chain.page, isDecoded), (page) => [...chain.layouts, page])

/** What a decision the router made for itself goes on to: its drawing, if it commits. */
const rendering = (decided: Decision): Effect.Effect<void> =>
  Matching.valueTags(decided, { Commit: (commit) => commit.render, Cancel: () => Effect.void })

const isPending = (run: ActionRunData) => run.status === "pending"
const newest = Order.mapInput(Order.Number, (run: ActionRunData) => run.id)
/** The runs of one intent on a page, or of one source, that may still be told. */
type Told = ReadonlyArray<ActionRunData>
/** The latest of them: the one shown. */
const latestOf = (told: Told): Option.Option<ActionRunData> =>
  Option.map(Option.liftPredicate(told, Arr.isReadonlyArrayNonEmpty), Arr.max(newest))

export const make = <Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  options: RouterOptions<Rt, Services, Reads, Layouts>,
  // The routes of the tree: their screens, and the services every loader, resource and
  // action of the whole tree needs, but what a layout's guards give the routes under it.
): Effect.Effect<Router<Rt | AsLayout<Layouts>>, InvalidRoutes, Navigation | Store | SessionIdentity | Scope.Scope | Services> =>
  Effect.gen(function*() {
    // An intent names one action on a branch: a form says no route, and an action's
    // state is told by address and intent. Refused before anything starts.
    yield* Arr.match(sharedIntents(options.routes.mounted), {
      onEmpty: () => Effect.void,
      onNonEmpty: (intents) => Effect.fail(new InvalidRoutes({ intents })),
    })
    const backend = yield* Navigation
    const store = yield* Store
    // The clock of the app, taken once as the store takes its own: a snapshot's time is
    // read against the clock that stamped it, whatever fiber asks.
    const clock = yield* Clock.Clock
    const scope = yield* Scope.Scope
    // Whose data the store holds: the app's session says, the router follows it.
    const session = yield* SessionIdentity
    const identity = MutableRef.make(yield* session.current)
    /** Whether a screen's resources are delivered to it: not on a server's render. */
    const delivers = options.resources !== false
    const branchRegistry = yield* RcMap.make({
      lookup: (branch: Scope.Closeable) => Effect.acquireRelease(
        Effect.suspend(() => Bool.match(branch.state._tag === "Closed", { onTrue: () => Effect.interrupt, onFalse: () => Effect.succeed(branch) })),
        (scope, exit) => Scope.close(scope, exit),
      ),
    })
    /** The work done for one session: what a change of session ends at once. */
    interface Generation {
      readonly scope: Scope.Closeable
      /** What holds the services of the branch on display, until another takes its place. */
      readonly display: MutableRef.MutableRef<Option.Option<Scope.Closeable>>
      readonly ready: Deferred.Deferred<void>
    }
    const newGeneration: Effect.Effect<Generation> = Effect.gen(function*() {
      return {
        scope: yield* Scope.fork(scope, "parallel"),
        display: MutableRef.make(Option.none<Scope.Closeable>()),
        ready: yield* Deferred.make<void>(),
      }
    })
    const generations = MutableRef.make(yield* newGeneration)
    const generation = () => MutableRef.get(generations)
    yield* Deferred.succeed(generation().ready, undefined)
    // Either owner can stop the work: closing the generation, or interrupting its caller.
    const owned = <A, E>(owner: Scope.Scope, task: Effect.Effect<A, E>) =>
      Effect.acquireUseRelease(Effect.forkIn(task, owner, { startImmediately: true }), Fiber.join, Fiber.interrupt)
    yield* Effect.when(store.rotate(MutableRef.get(identity)), Effect.succeed(MutableRef.get(identity) !== ""))
    // The app's services: what every route of the tree needs but what their guards give.
    // Without this fiber's Scope and span: a load, a guard or an action runs with its own.
    // Its tree too: what a guard's redirect to a route finds its address in.
    const services = Context.add(appServices(yield* Effect.context<Services>()), CurrentTree, Option.some<RouteTree>(options.routes))
    const routes = rank(options.routes.mounted)
    /** Whether an address is the router's: of this origin, and of one of its routes. */
    const claims = (url: URL) => url.origin === initialUrl.origin && Option.isSome(selectRoute(routes, url.pathname))
    // What `router.navigate` waits for, by the token it sends with its navigation.
    interface Operation {
      readonly token: string
      readonly deferred: Deferred.Deferred<Committed | DocumentLoad, NavigationAborted | OriginErrorData>
      /** Where it leads now, and by how many redirects: a guard's redirect moves both. */
      readonly href: string
      readonly attempt: number
    }
    const tokens = MutableHashMap.empty<string, Operation>()
    yield* Effect.addFinalizer(() => Effect.forEach(MutableHashMap.values(tokens), (operation) =>
      Deferred.fail(operation.deferred, new NavigationAborted({ href: operation.href })), { discard: true }))
    const tokenCount = MutableRef.make(0)
    const screenFibers = yield* FiberSet.make<unknown, unknown>()
    // Runs what the history or the renderer starts from their own callbacks (a dropped
    // request, a renderer's update) in this scope, and ends with it. Detached: each
    // starts its own trace.
    const fork = yield* detached(FiberSet.makeRuntime<never>())
    const renderer = yield* Renderer
    /** What the renderer needs to draw a screen, got ready before it is committed. No
     * route (a page with no layouts), nothing to ask. */
    const prepare = (target: Target): Effect.Effect<void, ViewUnavailable> =>
      Bool.match(Arr.isReadonlyArrayNonEmpty(target.routeIds), {
        onTrue: () =>
          Effect.suspend(() => renderer.prepare(target)).pipe(
            Effect.withSpan("Router.prepare", { attributes: { routeIds: target.routeIds.join(" "), state: target.state } }),
          ),
        onFalse: () => Effect.void,
      })
    // Called synchronously on each change: a renderer that draws inside the commit
    // must find the screen drawn when it returns, which a Stream's subscriber, a
    // fiber, cannot do.
    const drawers = new Map<(state: State) => void, boolean>()
    const screens = MutableRef.make(0)
    const nextScreen = (): ScreenId => ScreenId.make(MutableRef.incrementAndGet(screens))

    const loading = (url: URL, found: Found): LoadingData =>
      ({ _tag: "Loading", screenId: nextScreen(), href: address(url), routeId: found.route.id, params: found.params, search: found.search })
    const notFound = (url: URL): ScreenData => {
      const href = address(url)
      return { _tag: "NotFound", screenId: nextScreen(), href, routeId: null, error: new RouteNotFound({ href }) }
    }
    const invalid = (url: URL, found: InvalidMatch): ScreenData =>
      ({ _tag: "Invalid", screenId: nextScreen(), href: address(url), routeId: found.route.id, error: found.error })
    const failed = (url: URL, at: Match, error: OriginErrorData, layouts: ReadonlyArray<LayoutScreen>): ScreenData =>
      ({ _tag: "Failed", screenId: nextScreen(), href: address(url), routeId: at.route.id, params: at.params, search: at.search, error, layouts })

    const initialUrl = backend.currentUrl()
    // The router's state: one SubscriptionRef, the only place it is kept.
    const ref = yield* SubscriptionRef.make<State>({
      // The screen a document starts on, before anything of it is loaded.
      screen: Option.match(yield* match(routes, initialUrl), {
        onNone: () => notFound(initialUrl),
        onSome: (found) => Matching.valueTags(found, {
          Decoded: (found): ScreenData => loading(initialUrl, found),
          Invalid: (found) => invalid(initialUrl, found),
        }),
      }),
      pending: null,
      linkFailure: null,
      origin: null,
      actions: {},
      runs: [],
      source: "network",
    })
    const now = () => SubscriptionRef.getUnsafe(ref)

    /** What failed as a state was drawn: the renderer's own drawing (the first of
     * them), and what observers of the state threw. */
    interface Drawn {
      readonly render: Option.Option<Cause.Cause<never>>
      readonly observers: ReadonlyArray<unknown>
    }
    const nothingDrawn: Drawn = { render: Option.none(), observers: [] }
    // The state the drawers were last called with: a state is drawn once.
    const lastDrawn = MutableRef.make(Option.none<State>())
    /** Calls every drawer with the state as it is now, in one synchronous step, and
     * says what failed. A fiber may yield between its change and its drawing, and
     * another change be made and drawn meanwhile: drawn from the state there is, never
     * from the one it made, an older screen is never drawn over a newer one. */
    const drawNow = Effect.sync((): Drawn => {
      const state = now()
      const again = Option.exists(MutableRef.getAndSet(lastDrawn, Option.some(state)), (last) => last === state)
      // The drawers themselves, not a copy of them: one a drawing adds or removes is
      // heard in this very step.
      const heard: Iterable<readonly [(state: State) => void, boolean]> = Bool.match(again, { onTrue: () => [], onFalse: () => drawers })
      const failures = Arr.fromIterable(Iterable.flatMap(heard, ([drawer, renders]) =>
        Option.toArray(Option.map(Result.getFailure(Result.try(() => drawer(state))), (error) => ({ renders, error })))))
      return {
        render: Option.map(Arr.findFirst(failures, (failure) => failure.renders), (failure) => Cause.die(failure.error)),
        observers: failures.filter((failure) => !failure.renders).map((failure) => failure.error),
      }
    })

    /** Changes the state in one step, the change worked out from the state it
     * changes (None: no change), draws what it made, and gives what the change says
     * besides. Read and written apart, two changes at once could each write over the
     * other's. */
    type Changed<A> = readonly [said: A, patch: Option.Option<Partial<State>>]
    const modify = Effect.fnUntraced(function*<A>(change: (state: State) => Changed<A>, afterDraw?: (result: A) => Effect.Effect<void>) {
      const [said, changed] = yield* SubscriptionRef.modifySome(ref, (state) => {
        const [said, patch] = change(state)
        const next = Option.map(patch, (patch): State => ({ ...state, ...patch }))
        return [[said, Option.isSome(next)] as const, next] as const
      })
      const drawn = yield* Bool.match(changed, { onTrue: () => drawNow, onFalse: () => Effect.succeed(nothingDrawn) })
      // A renderer failure does not roll back the published state: its resource
      // bindings must still start their deliveries before we propagate that failure.
      if (afterDraw) yield* afterDraw(said)
      yield* Effect.forEach(drawn.observers, (error) => Effect.logError("Router observer failed", error), { discard: true })
      yield* Option.match(drawn.render, { onNone: () => Effect.void, onSome: (cause) => Effect.failCause(cause) })
      return said
    })
    const publishWith = (change: (state: State) => Option.Option<Partial<State>>) =>
      modify((state): Changed<void> => [undefined, change(state)])
    const publish = (patch: Partial<State>) => publishWith(() => Option.some(patch))
    // Background listeners must remain subscribed after a failed DOM update. A
    // commit itself still propagates the renderer failure to its navigation.
    const reportDrawFailure = (cause: Cause.Cause<never>) =>
      Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.failCause(cause),
        onFalse: () => Effect.logError("Background screen update failed", cause),
      })
    /** What the router does behind a screen has no navigation to fail, and nobody
     * waits for its fiber: its failure is logged. An interruption stays one. */
    const reportBackground = (message: string) => (cause: Cause.Cause<unknown>) =>
      Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.interrupt,
        onFalse: () => Effect.logError(message, cause),
      })
    /** A load behind a screen that fails leaves the screen as it is: said in the log. */
    const keepShown = Effect.ignore({ log: "Warn", message: "A screen's data could not be loaded again behind it" })

    // Where a guard led the document's first screen instead, if one did.
    const firstRedirect = MutableRef.make(Option.none<string>())
    /** The navigation `router.navigate` waits for, if this is still its attempt: one
     * a redirect has since replaced speaks for it no more. */
    const operationOf = (info: RouterInfo): Option.Option<Operation> =>
      Option.filter(
        Option.flatMap(Option.fromUndefinedOr(info.token), (token) => MutableHashMap.get(tokens, token)),
        (operation) => operation.attempt === (info.redirects ?? 0),
      )
    const settle = Effect.fn("Router.settle")(function*(
      info: RouterInfo,
      outcome: Result.Result<Committed | DocumentLoad, NavigationAborted | OriginErrorData>,
    ) {
      yield* Option.match(operationOf(info), {
        onNone: () => Effect.void,
        onSome: (operation) =>
          Result.match(outcome, {
            onSuccess: (told) => Deferred.succeed(operation.deferred, told),
            onFailure: (error) => Deferred.fail(operation.deferred, error),
          }),
      })
    })
    /** Tells whoever waits for a navigation that the router itself broke on it. */
    const breakOperation = (info: RouterInfo, cause: Cause.Cause<never>) =>
      Option.match(operationOf(info), {
        onNone: () => Effect.void,
        onSome: (operation) => Effect.asVoid(Deferred.failCause(operation.deferred, cause)),
      })
    const abortAttempt = (info: RouterInfo, href: string) =>
      settle(info, Result.fail(new NavigationAborted({ href })))
    const navigateBackend = (url: URL, history: "push" | "replace", info: RouterInfo) =>
      backend.navigate(url.href, { history, info, onAbort: () => fork(abortAttempt(info, address(url))) })

    const navigateFragment = (url: URL, history: "push" | "replace") =>
      Effect.suspend(() => {
        const href = address(url)
        const outcome: Committed = { _tag: "Committed", href }
        return backend.navigate(url.href, { history, info: {} }).committed.pipe(
          Effect.mapError(() => new NavigationAborted({ href })),
          Effect.as(outcome),
        )
      })

    // The app's schemas (what a route persists) may be asynchronous: they
    // are run as Effects. One that fails is a value that is not there.
    const decoded = (schema: Codec, raw: unknown) => Effect.option(Schema.decodeUnknownEffect(schema)(raw))
    const encoded = (schema: Codec, value: unknown) => Effect.option(Schema.encodeUnknownEffect(schema)(value))

    // Guards ------------------------------------------------------------------

    /** A match on display (or about to be): what its resources are bound to, by name. */
    interface Owner {
      readonly found: Found
      readonly generation: Generation
      readonly resources: Map<string, string>
    }
    const guarded = new WeakMap<GuardedRoute, Context.Context<Services>>()
    const mounted = new WeakMap<object, Owner>()
    const servicesFor = (at: Found) => guarded.get(at) ?? services
    /** The match a part of the screen was mounted for, if this session mounted it. */
    const liveOwner = (part: { readonly params: object }): Option.Option<Owner> =>
      Option.filter(Option.fromUndefinedOr(mounted.get(part.params)), (owner) => owner.generation === generation())
    /** The keys a part of the screen reads besides its own: its resources'. */
    const boundKeys = (part: { readonly params: object }): ReadonlyArray<string> =>
      Array.from(mounted.get(part.params)?.resources.values() ?? [])

    const branches = new WeakMap<GuardedRoute, ReadonlyArray<Scope.Closeable>>()
    const branchesOf = (at: GuardedRoute) => branches.get(at) ?? []
    const borrow = (leases: ReadonlyArray<Scope.Closeable>) =>
      Effect.forEach(leases, (scope) => RcMap.get(branchRegistry, scope), { discard: true })

    /** A guarded level the screen already shows under the same parents: its scope
     * and what its guards gave are used again, the guards not run. */
    const shownGuard = (at: Found, parents: ReadonlyArray<Scope.Closeable>) =>
      Arr.findFirst(layoutsOf(now().screen), (layout) =>
        liveOwner(layout).pipe(
          Option.filter((owner) =>
            owner.found.route === at.route && Equal.equals(layout.params, at.params) && Equal.equals(layout.search, at.search)
          ),
          Option.filter((owner) => {
            const prior = branchesOf(owner.found)
            return prior.length === parents.length + 1 && parents.every((parent, i) => parent === prior[i])
          }),
          Option.flatMap((owner) =>
            Option.map(Arr.last(branchesOf(owner.found)), (scope) => ({ scope, context: servicesFor(owner.found) }))
          ),
        ))

    const guardBranch = Effect.fnUntraced(function*(branch: ReadonlyArray<Found>, url: URL, attempt: Scope.Scope, initial: boolean) {
      const reused = new Map<GuardedRoute, Context.Context<never>>()
      const reuse = <A>(at: Found, context: Context.Context<never>, then: A) => {
        reused.set(at, context)
        return then
      }
      /** A guarded level's own scope, held by this attempt, under its parents'. Reused
       * only under the same parent services: two concurrent attempts for a fresh match
       * get independent scopes. */
      const guardedUnder = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
        Effect.gen(function*() {
          const own = yield* Option.match(shownGuard(at, parents), {
            onNone: () => Scope.make(),
            onSome: (shown) => Effect.sync(() => reuse(at, shown.context, shown.scope)),
          })
          yield* RcMap.get(branchRegistry, own).pipe(Scope.provide(attempt))
          return [...parents, own]
        })
      /** The scopes a level's guards run under, its own last: its parents', and one
       * of its own if it has guards. */
      const scopesOf = (at: Found, parents: ReadonlyArray<Scope.Closeable>): Effect.Effect<ReadonlyArray<Scope.Closeable>> =>
        // What a server's render already acquired for the first screen is used as it is.
        Option.match(Option.filter(Option.fromNullishOr(options.initialGuards?.get(at.route)), () => initial), {
          onSome: (context) => Effect.sync(() => reuse(at, context, parents)),
          onNone: () =>
            Bool.match(at.route.guards.length > 0, {
              onTrue: () => guardedUnder(at, parents),
              onFalse: () => Effect.succeed(parents),
            }),
        })
      yield* Effect.reduce(branch, (): ReadonlyArray<Scope.Closeable> => [], (parents, at) =>
        Effect.tap(scopesOf(at, parents), (parents) => Effect.sync(() => branches.set(at, parents))))
      return yield* runGuards(branch, url, services, (at) => reused.get(at),
        (at, context) => guarded.set(at, unsafeCoerce<Context.Context<Services>>(context)),
        (at) => branchesOf(at).at(-1),
      ).pipe(Scope.provide(attempt))
    })

    const closing = (scope: Option.Option<Scope.Closeable>, exit: Exit.Exit<unknown, unknown>) =>
      Option.match(scope, { onNone: () => Effect.void, onSome: (scope) => Scope.close(scope, exit) })

    // Acquire the next display's services before releasing the previous display.
    // RcMap removes each resource when its last attempt, display, action or load ends.
    const mountBranches = (leases: ReadonlyArray<Scope.Closeable>, id: NavigationId) => Effect.uninterruptible(Effect.gen(function*() {
      const owner = generation()
      const next = yield* Arr.match(leases, {
        onEmpty: () => Effect.succeedNone,
        onNonEmpty: (leases) =>
          Effect.gen(function*() {
            const next = yield* Scope.fork(owner.scope, "sequential")
            yield* borrow(leases).pipe(Scope.provide(next), Effect.onError((cause) => Scope.close(next, Exit.failCause(cause))))
            return Option.some(next)
          }),
      })
      const mine = generation() === owner && id === (yield* Ref.get(shown))
      yield* Bool.match(mine, {
        onFalse: () => closing(next, Exit.interrupt()),
        onTrue: () => closing(MutableRef.getAndSet(owner.display, next), Exit.void),
      })
    }))

    /** The query an address of a route reads, if the route reads one. */
    const queryAt = (found: Found, url: URL) => found.route.queryOf(found.params, url, found.search)
    /** The schema a route's data is kept with: its query's, if it reads one. */
    const dataCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
      Option.map(queryAt(found, url), (asked) => asked.source.definition.success)
    /** The same, for a route that keeps what it shows across reloads. */
    const persistedCodecOf = (found: Found, url: URL): Option.Option<Codec> =>
      Option.filter(dataCodecOf(found, url), () => found.route.persists)

    // The cache -------------------------------------------------------------

    const asLoadError = (routeId: RouteId) => (cause: Cause.Cause<unknown>) =>
      Bool.match(Cause.hasInterruptsOnly(cause), {
        onTrue: () => Effect.interrupt,
        onFalse: () => Effect.fail(loadErrorOf(routeId, cause)),
      })

    /** What a key is read with: its load, its timing, its schema and its tags. */
    interface KeyRead {
      readonly key: string
      readonly staleMillis: number
      readonly load: (signal: AbortSignal) => Effect.Effect<unknown, unknown, Services>
      /** Keeps the value in the store's storage too, encoded with it. */
      readonly schema: Option.Option<Codec>
      readonly freshness: () => Option.Option<Freshness.Freshness>
      readonly tags: (data: unknown) => ReadonlyArray<string>
    }

    /** Reads a key through the store, with the loader's services and an abort
     * signal for it, and its failures as the route's typed load errors. */
    const readKey = (found: Found, read: KeyRead, force: boolean) => {
      const owner = generation()
      // In a scope of its own, closed when the load ends: what the loader acquires is
      // released then, not when the router stops, and its signal is aborted with it.
      const task = Effect.scoped(
        Effect.flatMap(Effect.abortSignal, read.load).pipe(Effect.provide(servicesFor(found))),
      )
      return store.read(read.key, {
        staleMillis: read.staleMillis,
        force,
        schema: Option.getOrUndefined(read.schema),
        freshness: read.freshness,
        tags: read.tags,
        // A shared Store load may outlive its first reader. Hold the services
        // in the loader fiber itself until its last use.
        load: Arr.match(branchesOf(found), {
          onEmpty: () => task,
          onNonEmpty: (leases) => owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))),
        }),
      }).pipe(Effect.catchCause(asLoadError(found.route.id)))
    }

    const read = (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean): Effect.Effect<CacheRead, LoadErrorData> => {
      // A route that reads a query reads its entry as any data, with the query's timing,
      // tags and schema: the store is the one cache.
      const asked = queryAt(found, url)
      const query = Option.map(asked, (asked) => asked.source.definition)
      const key = dataKeyOf(found, url)
      // Each load timed by itself: by what its response says (for a route that goes by
      // HTTP) and by what the queries it read allow, if it read any. A query's entry
      // is timed as its query reads it (`whenStale`).
      const timed = Query.timedLoad(store, key, Option.match(query, {
        onNone: (): Query.LoadTiming => ({ mode: found.route.freshness, ownMillis: found.route.staleMillis, query: Option.none() }),
        onSome: Query.queryTiming,
      }))
      // A load of data memory has held is a revalidation.
      const cache = Query.revalidating(force || store.knows(key))
      return readKey(found, {
        key,
        staleMillis: Option.match(query, { onNone: () => found.route.staleMillis, onSome: (query) => query.staleMillis }),
        // What it reads (a load of its own, or a query built from others): the store
        // hears it, so a later change to one of them makes this old, and it is
        // kept for no longer than they are (`no-store` in one: by nobody).
        load: (signal) =>
          timed.attempt((respond) =>
            // The route's own services, erased by `AnyRoute`: the tree's, which the app provides.
            unsafeCoerce<(context: LoadContext) => Effect.Effect<unknown, unknown, Services>>(found.route[runLoader])({
              params: found.params,
              search: found.search,
              url,
              signal,
              formData: Option.getOrNull(formData),
              cache,
              respond,
            })),
        schema: Option.map(query, (query) => query.success),
        freshness: timed.freshness,
        // What the data answers to besides its key, for an action's `invalidates`. A
        // query's entries answer to the query (`invalidate()`) and to its own tags.
        tags: (data) =>
          Option.match(asked, {
            onNone: () => found.route.tagsOf(found.params, data, found.search),
            onSome: queryTags,
          }),
      }, force).pipe(Effect.withSpan("Router.load", { attributes: { route: found.route.id, key, force } }))
    }

    // Resources -------------------------------------------------------------

    // Late entries ------------------------------------------------------------
    //
    // A server's render may send a resource's entry after the first screen, in the
    // same response. Each is reserved: whoever would load it waits for it instead, and
    // adopts it in the store as the network's answer (or its typed failure). When the
    // response ends (or is cut), what never came is released, and loaded as any other.
    // One written in the store since it was reserved (a change made meanwhile) is not
    // adopted: it is older than what the store has.
    /** A shipped entry, and when the page received it: what its lifetime counts from. */
    interface Received {
      readonly entry: ShippedEntry
      readonly receivedAt: Option.Option<number>
    }
    const reserved = new Map<string, { readonly arrived: Deferred.Deferred<Option.Option<Received>>; readonly version: string }>()
    /** Lets go of what never came: whoever waits for it loads it as any other. */
    const releaseReserved = Effect.suspend(() =>
      Effect.forEach(reserved.values(), (reservation) => Deferred.succeed(reservation.arrived, Option.none()), { discard: true })
    )
    /** What a shipped entry was built from, told to this store at the versions it has
     * of them now: a later change to one of them here makes it old. */
    const builtFromShipped = (key: string, entry: ShippedEntry) =>
      Arr.match(entry.builtFrom ?? [], {
        onEmpty: () => Effect.void,
        onNonEmpty: (builtFrom) =>
          Effect.flatMap(
            Effect.forEach(builtFrom, (dep) => Effect.map(store.version(dep), (version) => [dep, version] as const)),
            (reads) => store.dependOn(key, new Map(reads)),
          ),
      })
    /** Puts a query's entry a server shipped in the store, as the network's answer,
     * with the timing the server's answer had (an HTTP max-age, say), not the query's
     * default, counted from when the page received it. With a version: only if the key
     * is still at it. */
    const adopt = (key: string, asked: AnyRouteQuery, { entry, receivedAt }: Received, value: unknown, ifVersion: Option.Option<string>) =>
      Effect.andThen(
        store.adopt(key, value, {
          lifetime: entry.lifetime,
          receivedAt: Option.getOrUndefined(receivedAt),
          schema: asked.source.definition.success,
          tags: queryTags(asked),
          ifVersion: Option.getOrUndefined(ifVersion),
        }),
        builtFromShipped(key, entry),
      )
    // The first screen's data as a server's render shipped it: answered by the
    // network for this very response, so that screen draws it as it is, without
    // asking again (a `no-cache` entry is stale at once). The next visit asks.
    const shippedForFirst = new Set<string>()
    // The first screen's failure as a server's render shipped it: that screen draws it
    // (its error view, its retry) instead of loading again. A retry or the next visit loads.
    const failedForFirst = new Map<string, LoadErrorData>()
    // The `no-store` answers a server's render drew the first screen with: each answers
    // its key for every level of the first decision that reads it, and goes when that
    // decision ends (however it ends). Never in the store: the next visit asks.
    const onceForFirst = new Map<string, { readonly value: unknown }>()

    /** A reserved entry that came, taken as its query reads it. */
    const taken = (key: string, asked: AnyRouteQuery, routeId: RouteId, received: Received, version: string): Effect.Effect<Arrival> =>
      Matching.valueTags(received.entry.result, {
        Success: ({ value }) =>
          Effect.flatMap(decoded(Schema.toCodecJson(asked.source.definition.success), value), Option.match({
            onNone: (): Effect.Effect<Arrival> => Effect.succeed(missing),
            onSome: (value): Effect.Effect<Arrival> => Effect.as(adopt(key, asked, received, value, Option.some(version)), adopted),
          })),
        Failure: ({ error }) =>
          Effect.map(decoded(Schema.toCodecJson(asked.source.definition.error), error), Option.match({
            onNone: (): Arrival => missing,
            onSome: (error): Arrival => ({ _tag: "Failed", error: new LoadFailed({ routeId, error }) }),
          })),
        Defect: () => Effect.succeed(missing),
      })

    /** What a resource came as, if a server's render was still sending it. */
    const awaitShipped = Effect.fn("Router.awaitShipped")(function*(key: string, asked: AnyRouteQuery, routeId: RouteId): Effect.fn.Return<Arrival> {
      return yield* Option.match(Option.fromUndefinedOr(reserved.get(key)), {
        onNone: () => Effect.succeed(missing),
        onSome: (reservation) =>
          Effect.gen(function*() {
            const received = yield* Deferred.await(reservation.arrived)
            reserved.delete(key)
            const current = Option.isSome(received) && (yield* store.version(key)) === reservation.version
            return yield* Option.match(Option.filter(received, () => current), {
              onNone: () => Effect.succeed(missing),
              onSome: (received) => taken(key, asked, routeId, received, reservation.version),
            })
          }),
      })
    })

    // Resource bindings belong to the match that will be mounted. Preparing a
    // concurrent navigation must never change the bindings of the visible screen.
    const mountOwner = (found: Found): Owner => {
      const owner = { found, generation: generation(), resources: new Map<string, string>() }
      mounted.set(found.params, owner)
      return owner
    }

    /** What a resource is read with: a key's read, of the query it is. */
    interface ResourceRead extends KeyRead {
      readonly asked: AnyRouteQuery
      readonly codec: Codec
    }

    const resourceRead = Effect.fnUntraced(function*(owner: Found, url: URL, name: string, resource: Resource) {
      // Only queries: what the types say (`Route.query`), and the app's bug otherwise.
      const asked = yield* Option.match(Option.liftPredicate(resource, isRouteQuery), {
        onNone: () => Effect.die(new ResourceNotAQuery({ routeId: owner.route.id, resource: name })),
        onSome: (asked) => Effect.succeed(asked),
      })
      const query = asked.source.definition
      const encodedKey = yield* Effect.result(Query.entryKey(query, asked.args))
      const key = Result.getOrElse(encodedKey, () => resourceKeyOf(dataKeyOf(owner, url), name))
      const timed = Query.timedLoad(store, key, Query.queryTiming(query))
      const read: ResourceRead = {
        key,
        staleMillis: query.staleMillis,
        schema: Option.some(query.success),
        codec: query.success,
        asked,
        tags: () => queryTags(asked),
        freshness: timed.freshness,
        load: (signal) =>
          Effect.gen(function*() {
            // Arguments that do not encode name no entry: nothing is loaded for them.
            yield* Effect.orDie(Effect.fromResult(encodedKey))
            const fetcher = yield* unsafeCoerce<Effect.Effect<Query.Fetcher<unknown, unknown, unknown>, never, Services>>(asked.source.fetcher)
            // A query built from others: told when they change, as any read of it is.
            return yield* timed.attempt((respond) =>
              fetcher(asked.args, { signal, cache: Query.revalidating(store.knows(key)), respond }))
          }),
      }
      return read
    })

    /** A route's resources, started as soon as its data is here: beside whatever
     * else the commit waits for (a slow layout), not after it. Only into the store:
     * the screen it commits reads them there, joining a load under way, and one the
     * navigation never commits stays there for whoever reads it next; one that may not
     * be kept (`no-store`) is handed to that screen only. Not for what the store holds
     * or what a server's render reserved; on a server (no `resources`), only what it
     * may ship. */
    const startResources = (at: Found, url: URL, data: unknown, into: Started) =>
      Effect.forEach(
        Object.entries(at.route.resourcesOf({ data, params: at.params, search: at.search }))
          .filter(([, resource]) => delivers || shippable(resource)),
        ([name, resource]) =>
          Effect.gen(function*() {
            const read = yield* resourceRead(at, url, name, resource)
            const held = reserved.has(read.key) || into.has(read.key) || Option.isSome(store.peek(read.key))
            yield* Effect.when(
              Effect.gen(function*() {
                const fiber = yield* Effect.forkIn(readKey(at, read, false), scope)
                into.set(read.key, fiber)
                options.onResourceStarted?.(read.key, Fiber.join(fiber))
              }),
              Effect.succeed(!held),
            )
          }),
        { discard: true },
      )

    /** One resource of a mounted match: where its answers are delivered. */
    interface Binding {
      readonly found: Found
      readonly url: URL
      /** The screen of the page it belongs to, or none for a layout's. */
      readonly page: Option.Option<ScreenId>
      readonly name: string
      readonly read: ResourceRead
    }

    /** A level's resources, bound to the match that will be mounted: what each shows
     * now (what memory holds is Ready at once, so Back finds it as it was; the rest
     * Loading), and the loads of those it does not hold fresh. One started for this
     * screen is its answer, however briefly it stays fresh. */
    const bindResources = Effect.fnUntraced(function*(found: Found, url: URL, data: unknown, page: Option.Option<ScreenId>, early: Started) {
      const owner = mountOwner(found)
      const bound = yield* Effect.forEach(
        Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search })),
        ([name, resource]) =>
          Effect.map(resourceRead(found, url, name, resource), (read) => {
            owner.resources.set(name, read.key)
            return { name, read, held: store.peek(read.key) }
          }),
      )
      const loads = bound.filter(({ held }) => !isFresh(held)).map(({ name, read, held }) =>
        loadResource({ found, url, page, name, read }, Option.isSome(held) && !early.has(read.key), Option.fromUndefinedOr(early.get(read.key))))
      return {
        bound,
        resources: Object.fromEntries(bound.map(({ name, held }) => [name, shownAs(held)])),
        loads: Bool.match(delivers, { onTrue: () => loads, onFalse: () => [] }),
      }
    })

    /** The screen of a route whose data is here, and what starts once it is drawn. */
    const readyScreen = Effect.fn("Router.readyScreen")(function*(found: Found, url: URL, given: {
      readonly data: unknown
      readonly layouts: ReadonlyArray<LayoutScreen>
      /** False for a no-store response: nothing of it goes to the history entry. */
      readonly keep: boolean
      /** A new screen's id, or the id of the screen it updates in place. */
      readonly screenId: ScreenId
      /** Its resources' loads, started as soon as its data was here. */
      readonly early: Started
    }) {
      const { data, layouts, keep, screenId, early } = given
      const key = dataKeyOf(found, url)
      const href = address(url)
      const { bound, resources, loads } = yield* bindResources(found, url, data, Option.some(screenId), early)
      const screen: ReadyData = {
        _tag: "Ready",
        screenId,
        key,
        href,
        routeId: found.route.id,
        params: found.params,
        search: found.search,
        data,
        layouts,
        resources,
      }
      const held = bound.flatMap(({ name, read, held }) => Option.toArray(held).map(({ data }) => ({ name, read, data })))
      // Started once the screen is drawn, for that screen only: another screen
      // interrupts the waiting, never the load, whose result stays in the cache.
      const persistHeld = Effect.andThen(
        persistData(found, url, screenId, key, data, keep),
        Effect.when(
          Effect.forEach(held, ({ name, read, data }) => persistResource(found.route, href, screenId, read, name, data), { discard: true }),
          Effect.succeed(keep),
        ),
      )
      const load = Effect.forEach(loads, (job) => FiberSet.run(screenFibers, job), { discard: true })
      return { screen, start: Effect.andThen(persistHeld, load) }
    })

    /** The binding that requested a value owns its delivery, including no-store
     * responses and failures, which have no Store notification. */
    const loadResource: (
      binding: Binding,
      force: boolean,
      // Its load, if one was started before the screen committed: its answer is this one's.
      early: Option.Option<Fiber.Fiber<CacheRead, LoadErrorData>>,
    ) => Effect.Effect<void> = Effect.fn("Router.loadResource")(function*(binding, force, early) {
      const { found, url, page, name, read } = binding
      const bound = () => mounted.get(found.params)?.resources.get(name) === read.key && Option.isSome(partAt(now().screen, found, page))
      if (!bound()) return
      const deliver = (value: ResourceShown) =>
        publishWith(({ screen }) =>
          Option.map(
            Option.flatMap(Option.liftPredicate(screen, bound), (screen) =>
              withPart(screen, found, page, (part) => ({ ...part, resources: { ...part.resources, [name]: value } }))),
            (screen) => ({ screen }),
          )
        )
      /** Its answer: the load started for it, or its own read. One that did not come
       * from the network is loaded again behind what it shows, unless a server just sent it. */
      const answered = (again: boolean) =>
        Effect.flatMap(
          Effect.result(Option.match(Option.filter(early, () => !force), {
            onSome: (early) => Fiber.join(early),
            onNone: () => readKey(found, read, force),
          })),
          Result.match({
            onFailure: (error) => deliver({ _tag: "Failed", error }),
            onSuccess: (answer) =>
              Effect.gen(function*() {
                for (const screenId of Option.toArray(Option.filter(page, () => answer.keep && bound()))) {
                  yield* persistResource(found.route, address(url), screenId, read, name, answer.data)
                }
                yield* deliver({ _tag: "Ready", value: answer.data })
                yield* Effect.when(
                  Effect.suspend(() => loadResource(binding, true, Option.none())),
                  Effect.succeed(again && answer.source !== "network" && !force),
                )
              }),
          }),
        )
      const shipped = yield* awaitShipped(read.key, read.asked, found.route.id)
      if (!bound()) return
      yield* Arrival.match(shipped, {
        Failed: ({ error }) => deliver({ _tag: "Failed", error }),
        Missing: () => answered(true),
        Adopted: () => answered(false),
      })
    })

    interface BindingUpdate {
      readonly owner: Owner
      readonly apply: (part: Part) => { readonly resources: Part["resources"]; readonly jobs: ReadonlyArray<Effect.Effect<void>> }
    }
    // Encoding query arguments may suspend. Prepare all keys before publishing the
    // data that declares them. Read current resource states only inside the commit.
    const planBindings = Effect.fnUntraced(function*(owner: Owner, url: URL, page: Option.Option<ScreenId>, data: unknown, force: boolean) {
      const found = owner.found
      const entries = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
      const plan = yield* Effect.forEach(entries, ([name, resource]) =>
        Effect.map(resourceRead(found, url, name, resource), (read) => ({ name, read })))
      return {
        owner,
        apply(part: Part) {
          const rows = plan.map(({ name, read }) => {
            const same = owner.resources.get(name) === read.key
            const held = store.peek(read.key)
            const shown = Option.filter(Option.fromUndefinedOr(part.resources[name]), () => same)
            return { name, read, same, held, shown: Option.getOrElse(shown, () => shownAs(held)) }
          })
          const jobs = delivers ? rows.filter(({ same, held }) => force || (!same && !isFresh(held))).map(({ name, read, held }) =>
            loadResource({ found, url, page, name, read }, force || Option.isSome(held), Option.none())) : []
          if (owner.resources.size === rows.length && rows.every(({ same }) => same)) return { resources: part.resources, jobs }
          owner.resources.clear()
          for (const { name, read } of rows) owner.resources.set(name, read.key)
          return { resources: Object.fromEntries(rows.map(({ name, shown }) => [name, shown])), jobs }
        },
      } satisfies BindingUpdate
    })

    const startJobs = (jobs: ReadonlyArray<Effect.Effect<void>>) =>
      Effect.forEach(jobs, (job) => FiberSet.run(screenFibers, job), { discard: true })

    // No-store reads have no Store version. Their receipts order asynchronous
    // preparations for a mounted part, including a newer answer equal to its old data.
    const latestRead = new WeakMap<object, object>()
    const reconcileResources = Effect.fn("Router.reconcileResources")(function*(part: Part, url: URL, page: Option.Option<ScreenId>,
      data: unknown, force: boolean, receipt?: object) {
      for (const owner of Option.toArray(liveOwner(part))) {
        const binding = yield* planBindings(owner, url, page, data, force)
        yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
          if (receipt && (latestRead.get(part.params) !== receipt || Option.isSome(store.peek(part.key)))) return [[], Option.none()]
          const current = Option.getOrUndefined(partAt(screen, owner.found, page))
          if (!current || mounted.get(current.params) !== owner || !Object.is(current.data, part.data)) return [[], Option.none()]
          const next = binding.apply(current)
          if (Object.is(current.data, data) && current.resources === next.resources) return [next.jobs, Option.none()]
          return [next.jobs, Option.map(withPart(screen, owner.found, page, (part) => ({ ...part, data, resources: next.resources })),
            (screen) => ({ screen }))]
        }, startJobs)
      }
    })

    const refreshResources = Effect.fn("Router.refreshResources")(function*() {
      const screen = now().screen
      const url = new URL(screen.href, backend.currentUrl())
      yield* Effect.forEach(layoutsOf(screen), (part) => reconcileResources(part, url, Option.none(), part.data, true), { discard: true })
      yield* Effect.forEach(Option.toArray(pageOf(screen)), (part) => reconcileResources(part, url, Option.some(part.screenId), part.data, true), { discard: true })
    })

    // Kept responses flow through the store subscription. A no-store response only
    // belongs to the match which asked for it and has no notification to deliver it.
    const acceptRead = Effect.fnUntraced(function*(found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) {
      const key = dataKeyOf(found, url)
      if (answer.keep && Option.isSome(store.peek(key))) return
      for (const part of Option.toArray(partAt(now().screen, found, page))) {
        const receipt = {}
        latestRead.set(part.params, receipt)
        if (!Object.is(part.data, answer.data)) yield* reconcileResources(part, url, page, answer.data, false, receipt)
      }
    })

    /** Loads a screen's data again behind it, in the router's scope. */
    const revalidate = (found: Found, url: URL, screenId: ScreenId) =>
      read(found, url, Option.none(), true).pipe(
        Effect.tap(({ data, keep }) => persistData(found, url, screenId, dataKeyOf(found, url), data, keep)),
        Effect.flatMap((answer) => Effect.andThen(acceptRead(found, url, Option.some(screenId), answer),
          publishWith(({ screen }) => Option.map(Option.liftPredicate(screen, isScreen(screenId)), () => ({ source: "network" as const }))))),
        keepShown,
        Effect.catchCause(reportDrawFailure),
        Effect.forkIn(generation().scope),
      )

    // Persist ---------------------------------------------------------------

    /** Whether an entry's part of the router's was written for the session there is now. */
    const mine = (own: OwnState) => (own.identity ?? "") === MutableRef.get(identity)

    /** Merges into the router's part of the current entry's state, if that entry
     * is still the one at `href`. */
    const writeOwn = (href: string, patch: (own: OwnState) => Option.Option<OwnState>) =>
      Effect.sync(() => {
        const entry = backend.currentState()
        const own = ownState(entry)
        const next = Option.flatMap(
          Option.liftPredicate(href, (href) => address(backend.currentUrl()) === href),
          // Another session's part of the entry is not this one's to build on.
          () => patch(Option.getOrElse(Option.liftPredicate(own, mine), (): OwnState => ({}))),
        )
        const base = Option.getOrElse(Option.liftPredicate(entry, Predicate.isObjectOrArray), () => ({}))
        for (const written of Option.toArray(next)) {
          backend.setState({ ...base, [STATE_KEY]: { ...written, identity: MutableRef.get(identity) } })
        }
      })

    const persistSnapshot = Effect.fnUntraced(function*(
      href: string, screenId: ScreenId, key: string, schema: Codec, data: unknown,
      keep: boolean, merge: (own: OwnState, snapshot: Option.Option<Snapshot>) => Option.Option<OwnState>,
    ) {
      const here = () => now().screen.screenId === screenId && address(backend.currentUrl()) === href
      /** The value as it is held now, encoded, goes to the entry: if nothing moved
       * while its encoder ran (the session, the screen, the entry, the value itself). */
      const stamped = (stamp: SnapshotStamp) =>
        Effect.gen(function*() {
          const owner = generation()
          const entryId = backend.currentEntryId?.()
          for (const value of Option.toArray(yield* encoded(schema, data))) {
            const current = yield* store.isCurrent(key, stamp.version)
            const unmoved = () =>
              current && generation() === owner && now().screen.screenId === screenId && backend.currentEntryId?.() === entryId &&
              Option.exists(store.snapshot(key, data), (again) => again.version === stamp.version)
            yield* Effect.when(writeOwn(href, (own) => merge(own, Option.some({ ...stamp, value }))), Effect.sync(unmoved))
          }
        })
      yield* Effect.when(
        Effect.suspend(() =>
          Option.match(Option.flatMap(Option.liftPredicate(key, () => keep), (key) => store.snapshot(key, data)), {
            // A validation may revoke a previously cacheable response. A fresh document
            // with memory-only versions must not restore its old copy from this entry.
            onNone: () => Effect.when(writeOwn(href, (own) => merge(own, Option.none())), Effect.sync(() => Option.isNone(store.peek(key)))),
            onSome: stamped,
          })
        ),
        Effect.sync(here),
      )
    })

    const persistData = Effect.fn("Router.persistData")(function*(found: Found, url: URL, screenId: ScreenId, key: string, data: unknown, keep: boolean) {
      const href = address(url)
      const shows = Option.exists(pageOf(now().screen), (page) => page.key === key)
      for (const schema of Option.toArray(Option.filter(persistedCodecOf(found, url), () => shows))) {
        yield* persistSnapshot(href, screenId, key, schema, data, keep, (own, snapshot) =>
          Option.match(snapshot, {
            onSome: (snapshot) => Option.some({ ...own, data: { href, key, ...snapshot } }),
            onNone: () => Option.map(Option.liftPredicate(own, (own) => own.data !== undefined), ({ data: _, ...rest }) => rest),
          }))
      }
    })

    /** Kept with its query's own schema, if the route keeps what it shows. */
    const persistResource = Effect.fn("Router.persistResource")(function*(route: MountedRoute, href: string, screenId: ScreenId, read: ResourceRead, name: string, value: unknown) {
      const key = read.key
      for (const schema of Option.toArray(Option.liftPredicate(read.codec, () => route.persists))) {
        yield* persistSnapshot(href, screenId, key, schema, value, true, (own, snapshot) =>
          Option.match(snapshot, {
            onSome: (snapshot) => Option.some({ ...own, resources: { ...own.resources, [name]: { ...snapshot, key } } }),
            onNone: () =>
              Option.map(
                Option.filter(Option.fromUndefinedOr(own.resources), (resources) => Object.hasOwn(resources, name)),
                ({ [name]: _, ...resources }) => ({ ...own, resources }),
              ),
          }))
      }
    })

    /** The data an entry kept for this address, if it decodes and nothing has been
     * written to its key since the snapshot was taken. */
    const keptData = Effect.fn("Router.keptData")(function*(found: Found, url: URL, entryState: unknown) {
      const own = ownState(entryState)
      const key = dataKeyOf(found, url)
      const asked = queryAt(found, url)
      const byHttp = Option.match(asked, { onNone: () => found.route.freshness, onSome: (asked) => asked.source.definition.freshness }) === "http"
      const kept = Option.all({ schema: persistedCodecOf(found, url), kept: Option.fromUndefinedOr(own.data) }).pipe(
        // Taken for another session: never drawn for this one.
        Option.filter(() => mine(own)),
        Option.filter(({ kept }) => kept.href === address(url) && kept.key === key),
        // What goes by HTTP is kept for as long as its response said: with nothing said, not at all.
        Option.filter(({ kept }) => !(kept.usableUntil === undefined && byHttp)),
        Option.filter(({ kept }) => !Option.exists(Option.fromNullishOr(kept.usableUntil), (until) => clock.currentTimeMillisUnsafe() >= until)),
      )
      return yield* Option.match(kept, {
        onNone: () => Effect.succeedNone,
        onSome: ({ schema, kept }) =>
          Effect.gen(function*() {
            const current = yield* store.isCurrent(key, kept.version)
            const data = Option.flatten(yield* Effect.when(decoded(schema, kept.value), Effect.succeed(current)))
            return Option.map(data, (data) => ({
              key,
              stamp: kept,
              tags: Option.match(asked, { onNone: () => found.route.tagsOf(found.params, data, found.search), onSome: queryTags }),
              data,
            }))
          }),
      })
    })

    /** Puts what the entry holds into the cache as already stale, so it is drawn at
     * once and loaded again behind it. Only where memory has nothing, and only what
     * is not older than what has been written since. */
    const seedFromEntry = Effect.fn("Router.seedFromEntry")(function*(found: Found, url: URL, entryState: unknown) {
      return yield* Option.match(yield* keptData(found, url, entryState), {
        onNone: () => Effect.succeed(false),
        onSome: (kept) =>
          Effect.gen(function*() {
            const seeded = yield* store.seed(kept.key, kept.data, kept.stamp.version, kept.stamp, kept.tags)
            yield* Effect.when(seedResources(found, url, kept.data, ownState(entryState)), Effect.succeed(seeded))
            return seeded
          }),
      })
    })
    /** The same for the resources the entry kept of that data: each under the key
     * its query has now, if the entry kept it under that one. */
    const seedResources = (found: Found, url: URL, data: unknown, own: OwnState) => {
      const kept = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
        .filter(() => found.route.persists)
        .flatMap(([name, resource]) =>
          Option.toArray(Option.all({
            raw: Option.fromUndefinedOr(own.resources?.[name]),
            asked: Option.liftPredicate(resource, isRouteQuery),
          })).map(({ raw, asked }) => ({ name, raw, asked })))
        .filter(({ raw, asked }) => !(raw.usableUntil === undefined && asked.source.definition.freshness === "http"))
      return Effect.forEach(kept, ({ name, raw, asked }) =>
        Effect.gen(function*() {
          for (const value of Option.toArray(yield* decoded(asked.source.definition.success, raw.value))) {
            const read = yield* resourceRead(found, url, name, asked)
            yield* Effect.when(
              store.seed(read.key, value, raw.version, raw, queryTags(asked)),
              Effect.succeed(raw.key === undefined || raw.key === read.key),
            )
          }
        }), { discard: true })
    }

    // Drawing ---------------------------------------------------------------

    /** Hands the next screen to the renderer, which shows it as it likes and publishes
     * it with `apply`. The patch is worked out again as it is published: a renderer
     * may publish later than it was asked, and what another navigation set meanwhile
     * (its pending) must stand. */
    const show = Effect.fn("Router.show")(function*(
      cause: ShowCause,
      makePatch: () => Partial<State>,
      how: {
        /** Whether this screen may still be published, asked as it is. */
        readonly mine: Effect.Effect<boolean>
      },
    ) {
      const to = makePatch().screen ?? now().screen
      yield* renderer.show(
        { cause, from: now().screen, to },
        Effect.asVoid(Effect.when(Effect.suspend(() => publish(makePatch())), how.mine)),
      )
    })
    /** How data that arrives for the screen on display is shown: by nobody's press,
     * and always its own to publish. */
    const arrival = { mine: Effect.succeed(true) }

    /** Draws a navigation's screen. Its `publish` comes after awaits (the screen's
     * fibers interrupted, the renderer's transition), during which a newer
     * navigation may have taken the screen: then it publishes nothing, and says so. */
    const draw = Effect.fn("Router.draw")(function*(makePatch: () => Partial<State>, request: NavigationRequest, id: NavigationId) {
      yield* FiberSet.clear(screenFibers)
      const published = yield* Ref.make(false)
      yield* show(Bool.match(request.initial === true, { onTrue: () => "first" as const, onFalse: () => "navigation" as const }), makePatch, {
        mine: Effect.tap(Effect.map(Ref.get(shown), (last) => last === id), (mine) => Ref.set(published, mine)),
      })
      return yield* Ref.get(published)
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
        Option.map(
          Option.liftPredicate({ pending, origin }, (held) => held.pending?.id === id || held.origin?.id === id),
          (held) => ({ pending: others(held.pending, id), origin: others(held.origin, id) }),
        )
      )

    // Navigations under way, from their decision until they are drawn, abandoned
    // or given up: the router's own included, the first screen not.
    const undrawn = new Set<object>()
    /** Counts a navigation under way until `done` is run: once, however often it is. */
    const underWay = () => {
      const one = {}
      undrawn.add(one)
      return Effect.sync(() => {
        undrawn.delete(one)
      })
    }
    /** A decision, counted as under way until what it decided is drawn or abandoned. */
    const counted = (decision: Effect.Effect<Decision>): Effect.Effect<Decision> =>
      Effect.suspend(() => {
        const done = underWay()
        return decision.pipe(
          Effect.flatMap((decided) =>
            Matching.valueTags(decided, {
              Commit: (commit): Effect.Effect<Decision> =>
                Effect.succeed({ ...commit, render: Effect.ensuring(commit.render, done), abandon: Effect.andThen(done, commit.abandon) }),
              Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(done, cancelled),
            })
          ),
          Effect.onError(() => done),
        )
      })

    /** The address in the URL bar without its fragment, as screens are told apart. */
    const urlPath = () => {
      const url = backend.currentUrl()
      return url.pathname + url.search
    }

    /** What the router decides for itself, with nobody's press behind it: the screen
     * of the address the URL bar has. */
    const ownRequest = (kind: NavigationRequest["kind"]): NavigationRequest => ({
      url: backend.currentUrl(),
      kind,
      deferred: false,
      formData: Option.none(),
      info: {},
      key: Option.none(),
      entryState: backend.currentState(),
    })

    /**
     * Once nothing is being decided, the screen is the one of the address in the URL
     * bar. A navigation that ends without drawing (interrupted, cancelled at its
     * origin, never committed) usually leaves both where they were; but Back, Forward
     * and a reload move the URL before they decide, and one of them stopped (Esc, a
     * link that then fails at its origin) left the URL without its screen. The router
     * then draws the URL's screen itself, as Back would have, numbered as the newest:
     * a navigation started after it still comes after it.
     */
    const resync: Effect.Effect<void> = Effect.suspend(() =>
      Bool.match(undrawn.size > 0 || pathOf(now().screen.href) === urlPath(), {
        onTrue: () => Effect.void,
        onFalse: () => Effect.flatMap(counted(decideAs(ownRequest("traverse"), nextNavigation())), rendering),
      })
    ).pipe(Effect.withSpan("Router.resync"))
    const resyncLater = Effect.suspend(() => Effect.forkIn(Effect.andThen(Effect.yieldNow, resync), scope)).pipe(Effect.asVoid)

    const decide = (request: NavigationRequest): Effect.Effect<Decision> =>
      Effect.suspend(() => {
        const id = nextNavigation()
        return counted(decideAs(request, id)).pipe(
          Effect.onError((cause) =>
            Bool.match(Cause.hasInterruptsOnly(cause), {
              onTrue: () => Effect.andThen(release(id), resyncLater),
              onFalse: () => Effect.andThen(breakOperation(request.info, cause), release(id)),
            })
          ),
          Effect.tap((decided) => Matching.valueTags(decided, { Cancel: () => resyncLater, Commit: () => Effect.void })),
        )
      })

    const decideAs = (request: NavigationRequest, id: NavigationId): Effect.Effect<Decision> =>
      Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
        const owner = generation()
        const attempt = yield* Scope.fork(owner.scope, "sequential")
        const decision = yield* restore(owned(owner.scope,
          Effect.andThen(Deferred.await(owner.ready), decideAttempt(request, id, attempt)),
        )).pipe(Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))))
        return yield* Matching.valueTags(decision, {
          Cancel: (cancelled): Effect.Effect<Decision> => Effect.as(Scope.close(attempt, Exit.interrupt()), cancelled),
          Commit: (commit): Effect.Effect<Decision> =>
            Effect.succeed({
              ...commit,
              render: owned(owner.scope, commit.render).pipe(Effect.onExit((exit) => Scope.close(attempt, exit))),
              abandon: commit.abandon.pipe(Effect.ensuring(Scope.close(attempt, Exit.interrupt()))),
            }),
        })
      }))

    /** How a navigation's decision commits: what draws its screen, and what it is
     * told if the browser never commits it. `page` is the route the address leads to,
     * if it leads to one, and `branch` the levels of it that load. */
    const committing = (request: NavigationRequest, id: NavigationId, page: Option.Option<Match>, branch: ReadonlyArray<Found>) => {
      const href = address(request.url)
      /** Another navigation has the screen: this one lets go, and says it was stopped. */
      const superseded = Effect.andThen(release(id), abortAttempt(request.info, href))
      return (patch: Partial<State>, after: Effect.Effect<unknown>, inPlace: boolean): Commit => {
        const settled = Effect.gen(function*() {
          const depth = branch.findIndex((at) => at.route.id === patch.screen?.routeId)
          const visible = Arr.findLast(branch.slice(0, depth + 1), (at) => guarded.has(at))
          yield* mountBranches(Option.match(visible, { onNone: () => [], onSome: branchesOf }), id)
          // What was written to the screen's keys while the navigation waited for the
          // rest of it (a slower layout, its views) was told to no screen: it reaches
          // this one now, as any later change would.
          yield* catchUp(now().screen)
          yield* settle(request.info, Result.succeed({ _tag: "Committed", href }))
          yield* after
        })
        const drawing = Effect.gen(function*() {
          yield* publishWith(({ origin }) =>
            Option.map(Option.filter(Option.fromNullOr(origin), (origin) => origin.id === id), (origin) => ({
              origin: { ...origin, phase: "committing" as const },
            }))
          )
          const drawn = yield* draw(() => ({
            linkFailure: null,
            source: "network",
            runs: keepPendingRuns(),
            ...patch,
            pending: others(now().pending, id),
            // Drawn: it settled. A newer one under way stays.
            origin: others(now().origin, id),
          }), request, id)
          // Not drawn: a newer navigation took the screen while this one was being drawn.
          yield* Bool.match(drawn, { onTrue: () => settled, onFalse: () => superseded })
        })
        return {
          _tag: "Commit",
          inPlace,
          render: Effect.gen(function*() {
            const newer = yield* Ref.modify(shown, (last) => [id < last, Math.max(last, id)] as const)
            yield* Bool.match(newer, { onTrue: () => superseded, onFalse: () => drawing })
          }).pipe(Effect.onError((cause) =>
            Bool.match(Cause.hasInterruptsOnly(cause), {
              onTrue: () => Effect.andThen(Effect.ignoreCause(release(id)), abortAttempt(request.info, href)),
              onFalse: () =>
                Effect.gen(function*() {
                  yield* release(id).pipe(Effect.ignoreCause)
                  // Surface a failed commit at its committed address. A broken
                  // error view cannot prevent delivery of the original defect.
                  const mine = (yield* Ref.get(shown)) === id
                  for (const at of Option.toArray(Option.filter(page, () => mine))) {
                    yield* publish({ screen: failed(request.url, at, new LoadDefect({ routeId: at.route.id, cause }), []) }).pipe(Effect.ignoreCause)
                    yield* mountBranches([], id).pipe(Effect.ignoreCause)
                  }
                  yield* breakOperation(request.info, cause)
                }),
            })
          )),
          // The browser never commits it (aborted once its precommit handler had
          // resolved): its render never runs, and it is told here instead.
          abandon: release(id).pipe(
            Effect.ensuring(abortAttempt(request.info, href)),
            Effect.ensuring(resyncLater),
          ),
        }
      }
    }

    const decideAttempt = Effect.fn("Router.decideAttempt")(function*(request: NavigationRequest, id: NavigationId, attempt: Scope.Scope): Effect.fn.Return<Decision> {
      const { url } = request
      return yield* Option.match(yield* matchChain(routes, url), {
        onNone: () => Effect.sync((): Decision => committing(request, id, Option.none(), [])({ screen: notFound(url) }, Effect.void, false)),
        onSome: (chain) =>
          Matching.valueTags(chain.page, {
            // Drawn by the route's error view: its code is got ready first, as any screen's.
            Invalid: (page): Effect.Effect<Decision> =>
              Effect.andThen(
                Effect.ignore(prepare({ routeIds: [page.route.id], state: "error" })),
                Effect.sync(() => committing(request, id, Option.some(page), [])({ screen: invalid(url, page) }, Effect.void, false)),
              ),
            Decoded: (page) => decideFound(request, id, attempt, chain.layouts, page),
          }),
      })
    })

    /** Decides a navigation to a route whose address decoded: its guards, then its
     * data and its views, each step ending the decision or leading to the next. */
    const decideFound = Effect.fnUntraced(function*(
      request: NavigationRequest,
      id: NavigationId,
      attempt: Scope.Scope,
      layouts: ReadonlyArray<Found>,
      found: Found,
    ): Effect.fn.Return<Decision> {
      const { url } = request
      const href = address(url)
      const route = found.route
      const branch = [...layouts, found]
      const pageKey = dataKeyOf(found, url)
      const first = request.initial === true
      const reloads = request.kind === "reload"
      const redirects = (request.info.redirects ?? 0) + 1
      const commit = committing(request, id, Option.some(found), branch)
      /** Whether a failure stays where the navigation started: the URL has not moved
       * yet, and its route draws that error at its origin. */
      const staysAtOrigin = (at: Found, error: OriginErrorData) => request.deferred && placementOf(at, error) === "origin"

      // The views of the screen it leads to get ready beside its data; the commit
      // waits for both. A failure drawn at the destination needs the error's view.
      const prepareError = (at: Found, held: ReadonlyArray<LayoutScreen>) =>
        Effect.ignore(prepare({ routeIds: [...held.map((layout) => layout.routeId), at.route.id], state: "error" }))

      // Guards ---------------------------------------------------------------

      /** Refused, or redirects that go round: the failure of the route whose guard
       * refused, at its origin or its destination as a load's would be. */
      const refusedAt = (at: Found, cause: Cause.Cause<unknown>): Effect.Effect<Decision> => {
        const error = loadErrorOf(at.route.id, cause)
        return Bool.match(staysAtOrigin(at, error), {
          onTrue: () =>
            Effect.gen(function*() {
              yield* publish({ linkFailure: { href, key: Option.getOrNull(request.key), error } })
              yield* settle(request.info, Result.fail(error))
              return cancel
            }),
          onFalse: () =>
            Effect.andThen(
              Effect.ignore(prepare({ routeIds: [at.route.id], state: "error" })),
              Effect.sync(() => commit({ screen: failed(url, at, error, []) }, Effect.void, false)),
            ),
        })
      }

      /** A guard led elsewhere: this decision ends, and the navigation there starts
       * once it has ended (not inside it: the history starts the redirect's own
       * decision, which would otherwise stop this one). */
      const follow = (to: URL): Effect.Effect<Decision> =>
        Effect.gen(function*() {
          MutableRef.update(firstRedirect, (before) => Option.orElse(Option.liftPredicate(address(to), () => first), () => before))
          // The navigation that asked is told once, when the redirect's is drawn.
          for (const operation of Option.toArray(operationOf(request.info))) {
            MutableHashMap.set(tokens, operation.token, { ...operation, attempt: redirects, href: address(to) })
          }
          // A link (the URL has not moved) goes on to the target, leaving no entry of the
          // guarded address; Back, a reload or the first screen (it moved) replace it.
          const history = Bool.match(request.deferred, { onTrue: () => "push" as const, onFalse: () => "replace" as const })
          const info = { token: request.info.token, key: Option.getOrNull(request.key), redirects }
          const redirecting = Effect.suspend(() =>
            Matching.value({ newer: id !== MutableRef.get(started), fragment: changesFragment(backend.currentUrl(), to) }).pipe(
              Matching.when({ newer: true }, () => abortAttempt(info, address(to))),
              Matching.when({ fragment: true }, () =>
                Effect.flatMap(Effect.result(navigateFragment(to, history)), (outcome) => settle(info, outcome))),
              Matching.orElse(() =>
                Effect.andThen(
                  Effect.sync(() => navigateBackend(to, history, info)),
                  // Not the router's: the browser loads it as a document.
                  Effect.when(settle(info, Result.succeed({ _tag: "DocumentLoad", href: address(to) })), Effect.sync(() => !claims(to))),
                )
              ),
            )
          )
          yield* Effect.forkIn(
            Effect.andThen(Effect.yieldNow, redirecting).pipe(Effect.onError((cause) => breakOperation(info, cause))),
            scope,
          )
          return cancel
        })

      // Data -------------------------------------------------------------------

      /** One level's read, with its resources started as soon as its data is here.
       * On the first screen, what a server's render shipped stands for it: its data as
       * fresh, and its failure for every level that reads it (a layout and its page
       * under one key), on that screen only: a retry or the next visit loads. */
      const reading = (at: Found, formData: Option.Option<FormData>, force: boolean, early: Started) => {
        const key = dataKeyOf(at, url)
        // The server's own answer: what it drew this screen with, even on a reload of
        // the document (a new document, a new render). A form posted is not it.
        const shipped = Option.filter(Option.fromUndefinedOr(onceForFirst.get(key)), () => first && Option.isNone(formData))
        return Effect.result(
          Option.match(Option.filter(Option.fromUndefinedOr(failedForFirst.get(key)), () => first), {
            onSome: (failure) => Effect.fail(failure),
            onNone: () =>
              Option.match(shipped, {
                onSome: ({ value }) => Effect.succeed<CacheRead>({ data: value, source: "network", keep: false }),
                onNone: () => read(at, url, formData, force),
              }),
          }),
        ).pipe(
          Effect.map(Result.map((answer): CacheRead =>
            Bool.match(first && answer.source === "stale-cache" && shippedForFirst.has(key), {
              onTrue: () => ({ ...answer, source: "cache" as const }),
              onFalse: () => answer,
            })
          )),
          Effect.tap(Result.match({
            onFailure: () => Effect.void,
            onSuccess: (answer) => startResources(at, url, answer.data, early),
          })),
        )
      }

      /** A layout whose data is here: its part of the screen, and what starts once
       * it is drawn (a no-store result has no cache notification to replay, so each
       * resource starts only once its layout can receive the result). */
      const layoutLevel = Effect.fnUntraced(function*(layout: Found, answer: CacheRead, early: Started) {
        const key = dataKeyOf(layout, url)
        const { resources, loads } = yield* bindResources(layout, url, answer.data, Option.none(), early)
        const screen: LayoutScreen = { routeId: layout.route.id, key, params: layout.params, search: layout.search, data: answer.data, resources }
        // Loaded again behind it when stale; the cache's change reaches the layout.
        const again = Bool.match(loadedAgain[answer.source], {
          onTrue: () => [keepShown(Effect.flatMap(read(layout, url, Option.none(), true),
            (answer) => acceptRead(layout, url, Option.none(), answer)))],
          onFalse: () => [],
        })
        return { screen, jobs: [...loads, ...again] }
      })

      // The page and its layouts load together, never one after another. Layouts
      // that share the page's key share its one load, through the cache. A form posts
      // to the page; its layouts only read, and hear the page's write. A failure is
      // drawn at its own level: inside the layouts that loaded.
      const loadChain = Effect.fn("Router.loadChain")(function*(pageForce: boolean, layoutForce: boolean) {
        const early: Started = new Map()
        const [layoutReads, pageRead] = yield* Effect.all([
          Effect.forEach(
            layouts,
            // A layout under the page's own key reads it as the page does: from the store too.
            (layout) =>
              Effect.map(reading(layout, Option.none(), layoutForce, early), Result.mapBoth({
                onSuccess: (answer) => ({ layout, answer }),
                onFailure: (error) => ({ at: layout, error }),
              })),
            { concurrency: "unbounded" },
          ),
          reading(found, request.formData, pageForce, early),
        ], { concurrency: "unbounded" })
        // The layouts that loaded, down to the first that did not.
        const loaded = Arr.takeWhile(layoutReads, Result.isSuccess)
        const levels = yield* Effect.forEach(loaded, ({ success }) => layoutLevel(success.layout, success.answer, early))
        return {
          /** The read each layout drawn was drawn with. */
          reads: loaded.map(({ success: { layout, answer } }): LevelRead => ({
            routeId: layout.route.id, key: dataKeyOf(layout, url), data: answer.data, keep: answer.keep,
          })),
          held: levels.map((level) => level.screen),
          startLayouts: Effect.forEach(levels.flatMap((level) => level.jobs), (job) => FiberSet.run(screenFibers, job), { discard: true }),
          early,
          // A layout under the same key may have been the read that found it in the
          // store; the page then says where its data came from, not that memory had it.
          storedByLayout: Arr.getSuccesses(layoutReads).some(({ layout, answer }) => answer.source === "stored" && dataKeyOf(layout, url) === pageKey),
          /** The page's data, or the first level that failed, outermost first. */
          outcome: Option.match(Arr.findFirst(layoutReads, Result.isFailure), {
            onSome: (broken) => Result.fail(broken.failure),
            onNone: () => Result.mapError(pageRead, (error) => ({ at: found, error })),
          }),
        }
      })
      type ChainLoaded = Effect.Success<ReturnType<typeof loadChain>>
      /** What a navigation draws: the page's data with its views, or the level that
       * failed and why (its load, or views that could not be had). */
      type Drawable = Result.Result<CacheRead, { readonly at: Found; readonly error: OriginErrorData }>
      type Prepared = Fiber.Fiber<Result.Result<void, ViewUnavailable>>
      /** The ready views of the screen, asked for apart: its page's, without which no
       * screen is Ready, and its layouts'. They load beside the data in the router's
       * scope, so what a navigation no longer waits for goes on loading for a retry. */
      const readyViews: Effect.Effect<{ readonly page: Prepared; readonly layouts: Prepared }> = Effect.all({
        page: Effect.forkIn(Effect.result(prepare({ routeIds: [route.id], state: "ready" })), scope),
        layouts: Effect.forkIn(Effect.result(prepare({ routeIds: layouts.map((layout) => layout.route.id), state: "ready" })), scope),
      })
      /** A screen waits for all its views, and what it fails with: any of them while it
       * can still be held at its origin. One that cannot draws without a layout's (it
       * stands aside, its page drawn in its place, until a later screen has it), never
       * without its page's. */
      const viewsFor = (views: Effect.Success<typeof readyViews>, held: boolean): Effect.Effect<Result.Result<void, ViewUnavailable>> =>
        Effect.map(Effect.all([Fiber.join(views.page), Fiber.join(views.layouts)]), ([page, layouts]) =>
          Bool.match(held, {
            onTrue: () => Result.flatMap(page, () => layouts),
            onFalse: () => page,
          }))
      /** Only data that came waits for its views: a failure is drawn without them. */
      const drawable = (chain: ChainLoaded, views: Effect.Effect<Result.Result<void, ViewUnavailable>>): Effect.Effect<Drawable> =>
        Result.match(chain.outcome, {
          onFailure: (failure) => Effect.succeed<Drawable>(Result.fail(failure)),
          onSuccess: (answer) =>
            Effect.map(views, Result.mapBoth({ onSuccess: () => answer, onFailure: (error) => ({ at: found, error }) })),
        })

      /** Tells whoever asked (a server) which read each level of a Ready screen is drawn with. */
      const tellReads = (screenId: ScreenId, chain: ChainLoaded, answer: CacheRead) =>
        Effect.sync(() =>
          options.onScreenReads?.(screenId, [...chain.reads, { routeId: route.id, key: pageKey, data: answer.data, keep: answer.keep }])
        )

      // An immediate commit moves the URL now and loads in place. It loads what a
      // deferred one would: its layouts and its page, side by side.
      const immediate = (load: (pageForce: boolean) => Effect.Effect<ChainLoaded>): Effect.Effect<Decision> =>
        Effect.gen(function*() {
          const shownNow = loading(url, found)
          // Nothing is waited for: what the renderer does not have yet, it draws as it can.
          yield* Effect.forkIn(Effect.ignore(prepare({ routeIds: [route.id], state: "loading" })), scope)
          const views = yield* readyViews
          const arrive = Effect.gen(function*() {
            const chain = yield* load(false)
            // It cannot wait at its origin: a page view that could not be had takes the
            // screen as a failure, never a Ready screen without it.
            const outcome = yield* drawable(chain, viewsFor(views, false))
            yield* Effect.when(
              Result.match(outcome, {
                onFailure: ({ at, error }) =>
                  Effect.gen(function*() {
                    yield* prepareError(at, chain.held)
                    const screen = failed(url, at, error, chain.held)
                    yield* publishWith((state) => Option.map(Option.liftPredicate(state.screen, isScreen(shownNow.screenId)), () => ({ screen })))
                    yield* chain.startLayouts
                  }),
                onSuccess: (answer) =>
                  Effect.gen(function*() {
                    const ready = yield* readyScreen(found, url, {
                      data: answer.data,
                      layouts: chain.held,
                      keep: answer.keep,
                      screenId: nextScreen(),
                      early: chain.early,
                    })
                    yield* tellReads(ready.screen.screenId, chain, answer)
                    // The loading view goes, and the focus it held with it: the renderer moves it to the page.
                    yield* show("arrived", () => ({ screen: ready.screen, source: answer.source }), arrival)
                    yield* chain.startLayouts
                    yield* ready.start
                  }),
              }),
              // Only into the Loading screen it was started for.
              Effect.sync(() => now().screen.screenId === shownNow.screenId),
            )
          })
          return commit({ screen: shownNow }, FiberSet.run(screenFibers, arrive), false)
        })

      // Kept at the origin: the URL does not move, and the link says why.
      const failAtOrigin = Effect.fn("Router.failAtOrigin")(function*(error: OriginErrorData) {
        const state = now()
        yield* publish({
          pending: others(state.pending, id),
          linkFailure: { href, key: Option.getOrNull(request.key), error },
          origin: Option.getOrNull(Option.map(Option.fromNullOr(state.origin), (origin) =>
            Bool.match(origin.id === id, { onTrue: () => ({ ...origin, phase: "failed" as const, error }), onFalse: () => origin }))),
        })
        yield* settle(request.info, Result.fail(error))
        return cancel
      })

      /** A navigation that waits for its data before it moves the URL (a deferred
       * commit), or that already moved it and waits to draw (Back, a reload). */
      const waited = (load: (pageForce: boolean) => Effect.Effect<ChainLoaded>, force: boolean, fromEntry: boolean): Effect.Effect<Decision> =>
        Effect.gen(function*() {
          yield* publish({
            pending: { href, key: Option.getOrNull(request.key), id },
            linkFailure: null,
            // A newer navigation supersedes the one under way, and whatever failed before.
            origin: { id, phase: "pending", href, key: Option.getOrNull(request.key), source: request.source ?? null, error: null },
          })
          // Start the data read before an immediately rejected import can cancel its waiter.
          const loadingData = yield* Effect.forkChild(load(force), { startImmediately: true })
          const views = yield* readyViews
          // A navigation that can still be held cannot commit without its views: if they
          // fail first, it fails at its origin then, without waiting for its data, whose
          // load goes on into the store. Whichever fails first is the one told.
          const failureOf = (prepared: Prepared) =>
            Effect.flatMap(Fiber.join(prepared), Result.match({ onFailure: Effect.succeed, onSuccess: () => Effect.never }))
          const viewFailed = Effect.raceFirst(failureOf(views.page), failureOf(views.layouts))
          const loaded = Effect.map(Fiber.join(loadingData), (chain): Result.Result<ChainLoaded, ViewUnavailable> => Result.succeed(chain))
          const chain = yield* Bool.match(request.deferred, {
            onTrue: () => Effect.raceFirst(loaded, Effect.map(viewFailed, (error): Result.Result<ChainLoaded, ViewUnavailable> => Result.fail(error))),
            onFalse: () => loaded,
          })
          return yield* Result.match(chain, {
            onFailure: (error): Effect.Effect<Decision> => failAtOrigin(error),
            onSuccess: (chain) =>
              Effect.flatMap(drawable(chain, viewsFor(views, request.deferred)), Result.match({
                onFailure: ({ at, error }): Effect.Effect<Decision> =>
                  Bool.match(staysAtOrigin(at, error), {
                    onTrue: () => failAtOrigin(error),
                    onFalse: () =>
                      Effect.andThen(
                        prepareError(at, chain.held),
                        Effect.sync(() => commit({ screen: failed(url, at, error, chain.held) }, chain.startLayouts, false)),
                      ),
                  }),
                // The data and its views are here; the data is in the store too, so a retry
                // after views that could not be had finds it while it is fresh. Those keep a
                // navigation that can still be held at its origin; one that cannot (Back, a
                // reload) draws them as its failure.
                onSuccess: (answer): Effect.Effect<Decision> => arrived(chain, answer, fromEntry),
              })),
          })
        })

      /** Its data and its views are here: the screen it draws. */
      const arrived = (chain: ChainLoaded, answer: CacheRead, fromEntry: boolean): Effect.Effect<Decision> =>
        Effect.gen(function*() {
          const source: Source = Matching.value({ fromEntry, stored: chain.storedByLayout && answer.source === "stale-cache" }).pipe(
            Matching.when({ fromEntry: true }, () => "persisted" as const),
            Matching.when({ stored: true }, () => "stored" as const),
            Matching.orElse(() => answer.source),
          )
          const again = loadedAgain[source] || (reloads && source === "cache")
          // Only its query changed, on the same route, data and layouts: the screen on
          // display is updated in place, as a change to its data would be. It keeps its
          // id, so a renderer draws nothing anew, moves no focus and keeps the scroll.
          const inPlace = Option.filter(pageOf(now().screen), (shownNow) =>
            !reloads && shownNow.routeId === route.id &&
            shownNow.key === pageKey && pathOf(shownNow.href) !== pathOf(href) &&
            new URL(shownNow.href, url).pathname === url.pathname &&
            shownNow.layouts.map((layout) => layout.key).join("\n") === chain.held.map((layout) => layout.key).join("\n"))
          const ready = yield* readyScreen(found, url, {
            data: answer.data,
            layouts: chain.held,
            keep: answer.keep,
            screenId: Option.match(inPlace, { onNone: nextScreen, onSome: (shownNow) => shownNow.screenId }),
            early: chain.early,
          })
          yield* tellReads(ready.screen.screenId, chain, answer)
          const behind = Bool.match(again, { onTrue: () => revalidate(found, url, ready.screen.screenId), onFalse: () => Effect.void })
          return commit(
            { screen: ready.screen, source },
            Effect.andThen(chain.startLayouts, Effect.andThen(ready.start, behind)),
            Option.isSome(inPlace),
          )
        })

      /** Its guards let it open: what it draws, and when. */
      const opened: Effect.Effect<Decision> = Effect.gen(function*() {
        // Back, Forward, a reload and the first screen of a document can draw what the
        // entry kept, and load it again behind it.
        const fromEntry = !request.deferred && (yield* seedFromEntry(found, url, request.entryState))
        // A route that persists: a reload draws what is held (memory, store or entry)
        // and loads behind it, instead of waiting for the network.
        const swr = !request.deferred && route.persists && (yield* store.holds(pageKey, Option.getOrUndefined(dataCodecOf(found, url))))
        const force = (reloads && !swr) || Option.isSome(request.formData)
        const load = (pageForce: boolean) => loadChain(pageForce, reloads && !swr)
        // An immediate commit moves the URL now, unless the cache already has the
        // data. Back, Forward and reload always wait.
        return yield* Bool.match(route.commitWhen === "immediate" && request.deferred && !force && Option.isNone(store.peek(pageKey)), {
          onTrue: () => immediate(load),
          onFalse: () => waited(load, force, fromEntry),
        })
      })

      // Guards first, outermost to the page: nothing of the branch is read before they
      // let it open. A redirect leads elsewhere; a refusal is a failure of the route
      // whose guard refused.
      return yield* Matching.valueTags(yield* guardBranch(branch, url, attempt, first), {
        Open: () => opened,
        Refused: (refused) =>
          refusedAt(Option.getOrElse(Arr.findFirst(branch, (candidate) => candidate.route === refused.at), () => found), refused.cause),
        Redirect: (redirect) => {
          const to = new URL(redirect.href, url)
          return Bool.match(redirects <= MAX_REDIRECTS && address(to) !== href, {
            onTrue: () => follow(to),
            onFalse: () => refusedAt(found, Cause.die(new RedirectLoop({ href, redirects }))),
          })
        },
      })
    })

    // A key written anywhere (a load, a revalidation, a change the app made) reaches
    // the screen that shows it, in place.

    /** A part of the screen as a key's new value leaves it: its data, if the key is
     * its own (its resources then follow from the data, bound again), and each of its
     * resources that reads the key. None if nothing of it changed. */
    const told = <P extends Part>(part: P, key: string, data: unknown, plans: ReadonlyMap<object, BindingUpdate>) => {
      const owner = mounted.get(part.params)
      const arrived = Array.from(owner?.resources ?? [])
        .filter(([name, entry]) =>
          entry === key && !Option.exists(Option.fromUndefinedOr(part.resources[name]), (shown) => shown._tag === "Ready" && shown.value === data))
        .map(([name]) => [name, { _tag: "Ready", value: data }] as const)
      const resources = arrived.length ? { ...part.resources, ...Object.fromEntries(arrived) } : part.resources
      const plan = plans.get(part.params)
      if (part.key === key && !Object.is(part.data, data) && plan && plan.owner === owner) {
        const changed = { ...part, data, resources }
        const update = plan.apply(changed)
        return Option.some({ part: { ...changed, resources: update.resources }, jobs: update.jobs })
      }
      return Option.map(Option.liftPredicate({ ...part, resources }, () => arrived.length > 0), (part) => ({ part, jobs: [] }))
    }

    const onChange = Effect.fn("Router.onChange")(function*(key: string): Effect.fn.Return<void> {
      for (const held of Option.toArray(store.peek(key))) {
        const shown = now().screen
        const url = new URL(shown.href, backend.currentUrl())
        const plans = new Map<object, BindingUpdate>()
        const preparePart = Effect.fnUntraced(function*(part: Part, page: Option.Option<ScreenId>) {
          if (part.key !== key || Object.is(part.data, held.data)) return
          for (const owner of Option.toArray(liveOwner(part))) {
            plans.set(part.params, yield* planBindings(owner, url, page, held.data, false))
          }
        })
        for (const part of layoutsOf(shown)) yield* preparePart(part, Option.none())
        for (const part of Option.toArray(pageOf(shown))) yield* preparePart(part, Option.some(part.screenId))
        yield* modify(({ screen }): Changed<ReadonlyArray<Effect.Effect<void>>> => {
          if (!hasLayouts(screen) || !Option.exists(store.peek(key), (latest) => Object.is(latest.data, held.data))) return [[], Option.none()]
          const layouts = screen.layouts.map((layout) => ({ layout, change: told(layout, key, held.data, plans) }))
          const page = Option.flatMap(pageOf(screen), (page) => told(page, key, held.data, plans))
          const changes = [...layouts.flatMap(({ change }) => Option.toArray(change)), ...Option.toArray(page)]
          if (!changes.length) return [[], Option.none()]
          return [changes.flatMap(({ jobs }) => jobs), Option.some({ screen: {
            ...Option.match(page, { onNone: () => screen, onSome: ({ part }) => part }),
            layouts: layouts.map(({ layout, change }) => Option.match(change, { onNone: () => layout, onSome: ({ part }) => part })),
          } })]
        }, startJobs)
      }
    })
    // An asynchronous argument encoder for one key must not block subsequent writes
    // (including a newer value for that key). Screen work starts immediately.
    const followChange = (key: string) => FiberSet.run(screenFibers, onChange(key).pipe(Effect.catchCause(reportDrawFailure)))
    /** Tells a screen just committed of what its keys hold now: its data, its layouts'
     * and its resources'. A key that did not change since it was read changes nothing. */
    const catchUp = (screen: ScreenData) => {
      const parts: ReadonlyArray<Part> = [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
      const keys = new Set(parts.flatMap((part) => [part.key, ...boundKeys(part)]))
      return Effect.forEach(keys, followChange, { discard: true })
    }
    const changes = yield* store.changes
    yield* Effect.forkIn(detached(Effect.forever(Effect.flatMap(PubSub.take(changes), followChange))), scope)
    // A key made old by anyone (a query's `invalidate`): what the screen shows of it
    // loads again now, behind it, and its change reaches the screen in place.
    const visibleKey = (key: string) => {
      const screen = now().screen
      const parts: ReadonlyArray<Part> = [...Option.toArray(pageOf(screen)), ...layoutsOf(screen)]
      return parts.some((part) => part.key === key || boundKeys(part).includes(key))
    }
    yield* store.retainWhile(visibleKey)
    const expirations = yield* store.expirations
    yield* Effect.forkIn(
      detached(Effect.forever(Effect.flatMap(PubSub.take(expirations), (key) =>
        Effect.when(
          Effect.suspend(() => Effect.forkIn(refreshBehind, generation().scope)),
          Effect.sync(() => visibleKey(key)),
        ).pipe(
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
    const hasAction = (url: URL, intent: string) =>
      Option.exists(selectRoute(routes, url.pathname), (chain) =>
        [chain.page, ...chain.layouts].some(({ route }) => Rec.has(route.actionsOf, intent)))

    /** The route of the chain that has an action of this name, with its params decoded:
     * the only one, since a branch declares an intent once (`InvalidRoutes`). */
    const actionAt = (url: URL, intent: string) =>
      Effect.map(matchChain(routes, url), (chain) =>
        Option.flatMap(Option.flatMap(chain, branchOf), (branch) =>
          Arr.findLast(branch, (at, index) =>
            Option.map(Rec.get(at.route.actionsOf, intent), (declared) => ({
              at,
              action: runnable<Services>(declared),
              branch: branch.slice(0, index + 1),
            })))))

    const setRun = (id: string, run: ActionRunData) => publishWith(({ actions }) => Option.some({ actions: { ...actions, [id]: run } }))

    /** Loads again what is on screen, behind what it shows: after a change, so the
     * page and its layouts show what the server now has, even where nothing named it. */
    const refreshScreen = Effect.fn("Router.refreshScreen")(function*() {
      const screen = now().screen
      const url = new URL(screen.href, backend.currentUrl())
      const parts: ReadonlyArray<Part> = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
      // Each key once, whichever of them read it.
      const byKey = new Map(parts.flatMap((part) => Option.toArray(liveOwner(part)).map((owner) => [part.key, owner.found] as const)))
      yield* Effect.forEach(
        byKey.values(),
        (at) =>
          read(at, url, Option.none(), true).pipe(
            // The entry's snapshot follows, so a reload draws what the server said.
            Effect.tap(({ data, keep }) => persistData(at, url, screen.screenId, dataKeyOf(at, url), data, keep)),
            Effect.tap((answer) => Effect.forEach(parts.filter((part) => part.key === dataKeyOf(at, url)), (part) =>
              Effect.forEach(Option.toArray(liveOwner(part)), (owner) => acceptRead(owner.found, url,
                "screenId" in part ? Option.some(part.screenId) : Option.none(), answer), { discard: true }), { discard: true })),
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
    const byIntent = new Map<string, Told>()
    const bySource = new Map<unknown, Told>()
    /** A group's runs after a change to them, and the latest of them: a group left
     * with none is let go. */
    const retell = <K>(groups: Map<K, Told>, group: K, change: (told: Told) => Told): Option.Option<ActionRunData> => {
      const told = change(groups.get(group) ?? [])
      groups.delete(group)
      for (const some of Option.toArray(Option.liftPredicate(told, Arr.isReadonlyArrayNonEmpty))) groups.set(group, some)
      return latestOf(told)
    }
    const tellIn = <K>(groups: Map<K, Told>, group: K, run: ActionRunData) =>
      retell(groups, group, (told) => [...told.filter((other) => other.id !== run.id && (isPending(run) || other.id > run.id)), run])
    const untellIn = <K>(groups: Map<K, Told>, group: K, id: RunId) =>
      retell(groups, group, (told) => told.filter((run) => run.id !== id))

    /** What the buttons of the screen left said goes with it; what still runs stays. */
    const keepPendingRuns = () => {
      for (const source of Array.from(bySource.keys())) retell(bySource, source, (told) => told.filter(isPending))
      return now().runs.filter(isPending)
    }

    /** The summary of an intent on a page: its latest run that may be told, or none. */
    const showIntent = (actionKey: string, run: Option.Option<ActionRunData>) =>
      Option.match(run, {
        onSome: (run) => setRun(actionKey, { ...run, source: null }),
        onNone: () =>
          publishWith(({ actions }) =>
            Option.map(
              Option.liftPredicate(actions, Rec.has(actionKey)),
              ({ [actionKey]: _, ...rest }) => ({ actions: rest }),
            )
          ),
      })
    /** A source's run in `runs`: its latest that may be told, or none. */
    // A run is stored as the schema has it; the state reads it typed by the routes.
    const showSource = (source: unknown, run: Option.Option<ActionRunData>) =>
      publishWith(({ runs }) => {
        const shown = Arr.findFirst(runs, (other) => other.source === source)
        return Option.match(run, {
          onNone: () => Option.map(shown, () => ({ runs: runs.filter((other) => other.source !== source) })),
          onSome: (run) =>
            Option.match(shown, {
              onNone: () => Option.some({ runs: [...runs, run] }),
              onSome: (before) =>
                Option.map(Option.liftPredicate(run, (run) => run !== before), (run) => ({
                  runs: runs.map((other) => Bool.match(other === before, { onTrue: () => run, onFalse: () => other })),
                })),
            }),
        })
      }).pipe(Effect.withSpan("Router.showSource"))

    const performAction = Effect.fn("Router.performAction")(function*(
      actionScope: Scope.Scope,
      url: URL,
      intent: string,
      formData: FormData,
      /** Asked of one route: the address has to be that route's, or one under it. */
      of: Option.Option<AnyRoute>,
      /** What sent it, if anything did. */
      source: Option.Option<{}>,
    ) {
      const href = address(url)
      const { action, at, branch } = yield* Option.match(
        Option.filter(yield* actionAt(url, intent), (found) => !Option.exists(of, (route) => found.at.route.descriptor !== route)),
        { onNone: () => Effect.fail(new RouteNotFound({ href })), onSome: (found) => Effect.succeed(found) },
      )
      // By path: a form posts to its page's path, whatever query the page was opened with.
      const actionKey = actionKeyOf(url, intent)
      const id = RunId.make(yield* Ref.updateAndGet(mutations, (n) => n + 1))
      // The form's text fields, but the intent: what the action's own schema decodes.
      // Only text fields are taken, so they always decode: a failure here is a bug.
      const fields: FormFieldsType = yield* Schema.decodeUnknownEffect(FormFields)(
        Object.fromEntries([...formData].filter(([name, value]) => name !== "intent" && Predicate.isString(value))),
      ).pipe(Effect.orDie)
      const say = (status: ActionRunData["status"], error: Option.Option<ActionErrorData>) => {
        const run: ActionRunData = { id, routeId: at.route.id, source: Option.getOrNull(source), intent, href, status, input: fields, error: Option.getOrNull(error) }
        return Effect.andThen(
          // The page's summary of the intent holds no element: only `runs` does, and
          // lets it go with its screen.
          Effect.suspend(() => showIntent(actionKey, tellIn(byIntent, actionKey, { ...run, source: null }))),
          Effect.suspend(() =>
            Option.match(source, {
              onNone: () => Effect.void,
              onSome: (source) => showSource(source, tellIn(bySource, source, run)),
            })
          ),
        )
      }
      const fail = (error: ActionErrorData) => Effect.andThen(say("error", Option.some(error)), Effect.fail(error))
      const key = dataKeyOf(at, url)
      // Whether the optimistic change is shown and not yet settled: what a failure
      // or an interruption takes back, and a success keeps, once.
      const patched = MutableRef.make(false)
      const settlePatch = (how: (key: string, id: RunId) => Effect.Effect<void>) =>
        Effect.when(Effect.suspend(() => how(key, id)), Effect.sync(() => MutableRef.getAndSet(patched, false)))
      // An interrupted action is no failure of the app's: this run's change is taken
      // back, and it is no longer pending, as if it had never been sent. It covers the
      // whole life of the run from its pending on, its input's decoding included.
      const actionGeneration = generation()
      const forget = Effect.when(
        Effect.gen(function*() {
          yield* settlePatch(store.unpatch)
          yield* Option.match(source, {
            onNone: () => Effect.void,
            onSome: (source) => showSource(source, untellIn(bySource, source, id)),
          })
          yield* showIntent(actionKey, untellIn(byIntent, actionKey, id))
        }),
        Effect.sync(() => generation() === actionGeneration),
      )

      /** The action itself, once its branch's guards let it through: with what they
       * gave over the app's services. */
      const run = (context: Context.Context<never>) =>
        Effect.gen(function*() {
          // The action's schema may be asynchronous, and needs no services.
          const input = yield* Option.match(Option.fromNullishOr(action.input), {
            onNone: () => Effect.succeed<unknown>(fields),
            onSome: (schema) =>
              Schema.decodeUnknownEffect(schema, { errors: "all" })(fields).pipe(
                Effect.catch((error) => fail(new InvalidActionInput({ intent, issue: error.message, issues: validationIssues(error.issue) }))),
              ),
          })
          // Shown at once, on every screen with this key, and taken back alone if it fails
          // or is interrupted. Only over a value memory holds: a relative change applied
          // to a value not loaded yet could count twice once the load brings it.
          for (const optimistic of Option.toArray(Option.fromNullishOr(action.optimistic))) {
            MutableRef.set(patched, yield* store.patch(key, id, (data) => optimistic({ input, data })))
          }
          // The action's own effect, with what it needs: the services of the routes.
          const made: Effect.Effect<unknown, unknown, Services> = Effect.suspend(() =>
            action.run({ input, params: at.params, search: at.search, formData })
          )
          // In a scope of its own: what the action acquires is released when it ends.
          const exit = yield* Effect.exit(Effect.scoped(
            made.pipe(Effect.provide(unsafeCoerce<Context.Context<Services>>(context))),
          ))
          return yield* Exit.match(exit, {
            onFailure: (cause) =>
              Bool.match(Cause.hasInterruptsOnly(cause), {
                // Interrupted from within (the action's own effect stopped itself): the same.
                onTrue: () => Effect.interrupt,
                onFalse: () =>
                  Effect.andThen(
                    settlePatch(store.unpatch),
                    fail(Option.match(Cause.findErrorOption(cause), {
                      onSome: (error): ActionErrorData => new ActionFailed({ intent, error }),
                      onNone: (): ActionErrorData => new ActionDefect({ intent, cause }),
                    })),
                  ),
              }),
            // Made: the change becomes part of the value, so nothing flickers back. What it
            // made old (named keys and tags) loads again before it is drawn next; what is
            // on screen loads again now, behind it, as the safety net for what nobody named.
            onSuccess: (result) =>
              Effect.gen(function*() {
                yield* settlePatch(store.keep)
                // Saved already: an `invalidates` that throws is logged, and the action is
                // still done. Nothing named is made old, and what is on screen loads
                // again behind it, as for what nobody named: it never runs again.
                const named = yield* Effect.try(() => action.invalidates?.({ input, params: at.params, search: at.search, result }) ?? []).pipe(
                  Effect.catchCause((cause) =>
                    Effect.as(Effect.logError("An action was saved, but its invalidates threw: what is on screen loads again.", cause), [])),
                )
                const shownNow = now().screen
                const onScreen = new Set([...layoutsOf(shownNow), ...Option.toArray(pageOf(shownNow))].map((part) => part.key))
                yield* store.expire(named.filter((name) => !onScreen.has(name)))
                yield* say("done", Option.none())
                yield* Effect.forkIn(refreshBehind, generation().scope)
                return result
              }),
          })
        })

      const sent = Effect.gen(function*() {
        yield* say("pending", Option.none())
        // The guards of its route's branch first, as a navigation to it would run them:
        // an action sent straight to a guarded address is refused, or led elsewhere,
        // before its input is read or its effect runs.
        return yield* Matching.valueTags(yield* guardBranch(branch, url, actionScope, false), {
          Open: ({ context }) => run(context),
          Redirect: (redirect) =>
            Effect.andThen(
              Effect.forkIn(
                Effect.sync(() => backend.navigate(new URL(redirect.href, url).href, { history: "push", info: { redirects: 1 } })),
                scope,
              ),
              fail(new ActionRedirected({ intent, href: redirect.href })),
            ),
          Refused: (refused) =>
            fail(Option.match(Cause.findErrorOption(refused.cause), {
              onSome: (error): ActionErrorData => new ActionGuardFailed({ intent, routeId: refused.at.id, error }),
              onNone: (): ActionErrorData => new ActionDefect({ intent, cause: refused.cause }),
            })),
        })
      })
      return yield* sent.pipe(Effect.onInterrupt(() => forget))
    })

    const runAction = (url: URL, intent: string, form: FormData, route: Option.Option<AnyRoute>, source: unknown) =>
      Effect.suspend(() => {
        const owner = generation()
        return owned(owner.scope, Effect.andThen(Deferred.await(owner.ready),
          Effect.scopedWith((actionScope) => performAction(actionScope, url, intent, form, route, Option.fromNullishOr(source)))))
      })

    // The first screen of the document is numbered before anything can be heard: a
    // navigation the history hands over while the server's answers are still being
    // decoded (a click) is newer than it, and the first never takes the screen after it.
    const firstId = nextNavigation()
    yield* backend.listen({
      acts: (url, formData, _key, source) => {
        const claimed = Option.filter(intentOf(formData), (intent) => hasAction(url, intent))
        // Several at once, and none stops a navigation or another action.
        for (const intent of Option.toArray(claimed)) runAction_(Effect.ignore(runAction(url, intent, formData, Option.none(), source)))
        return Option.isSome(claimed)
      },
      claims,
      decide,
      // Whoever waits for it is told: one nobody waits for is told to nobody.
      dropped: (request) => {
        fork(abortAttempt(request.info, address(request.url)))
      },
    })

    // What a server's render shipped for the first screen: each entry its layouts and
    // page read, decoded with its own query, goes in the store as the network's answer.
    // One of another key, query or shape is left out, and loaded as it would be.
    type Shipped = NonNullable<RouterOptions<Rt>["hydrate"]>

    /** A resource of a level whose data was shipped: adopted too, if it came fresh with it. */
    const adoptResource = Effect.fnUntraced(function*(entries: ReadonlyArray<ShippedEntry>, receivedAt: Option.Option<number>, asked: AnyRouteQuery) {
      const key = yield* Effect.option(Query.entryKey(asked.source.definition, asked.args))
      const shipped = Option.flatMap(key, (key) => Option.map(Arr.findFirst(entries, (entry) => entry.key === key), (entry) => ({ key, entry })))
      for (const { key, entry } of Option.toArray(shipped)) {
        yield* Matching.valueTags(entry.result, {
          Success: ({ value }) =>
            Effect.flatMap(decoded(Schema.toCodecJson(asked.source.definition.success), value), Option.match({
              onNone: () => Effect.void,
              onSome: (value) => adopt(key, asked, { entry, receivedAt }, value, Option.none()),
            })),
          Failure: () => Effect.void,
          Defect: () => Effect.void,
        })
      }
    })

    /** Its resources that are queries, shipped fresh with a level's data: adopted too. */
    const adoptResourcesOf = (entries: ReadonlyArray<ShippedEntry>, receivedAt: Option.Option<number>, at: Found, value: unknown) =>
      Effect.forEach(
        Object.values(at.route.resourcesOf({ data: value, params: at.params, search: at.search })).filter(isRouteQuery),
        (resource) => adoptResource(entries, receivedAt, resource),
        { discard: true },
      )

    /**
     * A level's `no-store` answer, as the server drew the first screen with it: kept for
     * the first decision alone, never in the store. A copy this client held of the key
     * (memory, its storage, a history entry's snapshot) is older: revoked, as a `no-store`
     * read here would revoke it, so it is neither drawn nor seeded nor read the next time.
     * Only while the key is at the version it had before the answer was decoded, and the
     * session is the render's: a write made meanwhile (the app's, or another session's
     * store) is newer, and the level reads that instead.
     */
    const onceLevel = (shipped: Shipped, at: Found, key: string, asked: AnyRouteQuery, datum: InitialDatum) =>
      Effect.gen(function*() {
        const version = yield* store.version(key)
        const value = yield* decoded(Schema.toCodecJson(asked.source.definition.success), datum.value)
        // The session now, as the app says it (the router may not have heard a change yet).
        const mine = Effect.map(session.current, (now) => now === shipped.identity && MutableRef.get(identity) === shipped.identity)
        for (const one of Option.toArray(value)) {
          const revoked = (yield* mine) && (yield* store.revoke(key, version))
          yield* Effect.when(
            Effect.andThen(
              Effect.sync(() => {
                onceForFirst.set(key, { value: one })
              }),
              adoptResourcesOf(shipped.entries, Option.fromUndefinedOr(shipped.receivedAt), at, one),
            ),
            Effect.map(mine, (still) => revoked && still),
          )
        }
      })

    /** One level of the first screen: what the server shipped for the query it reads. */
    const adoptLevel = (shipped: Shipped, at: Found) => {
      const { entries } = shipped
      const receivedAt = Option.fromUndefinedOr(shipped.receivedAt)
      const key = dataKeyOf(at, initialUrl)
      const cached = Option.flatMap(queryAt(at, initialUrl), (asked) =>
        Option.map(
          Arr.findFirst(entries, (entry) => entry.key === key && entry.query === asked.source.definition.name),
          (entry) => ({ asked, entry }),
        ))
      // Read by a layout and its page alike: taken once.
      const once = Option.flatMap(Option.filter(queryAt(at, initialUrl), () => !onceForFirst.has(key)), (asked) =>
        Option.map(
          Arr.findFirst(shipped.initialData ?? [], (datum) => datum.key === key && datum.query === asked.source.definition.name),
          (datum) => ({ asked, datum }),
        ))
      return Option.match(cached, {
        onNone: () =>
          Option.match(once, {
            onNone: () => Effect.void,
            onSome: ({ asked, datum }) => onceLevel(shipped, at, key, asked, datum),
          }),
        onSome: ({ asked, entry }) =>
          Matching.valueTags(entry.result, {
            Defect: () =>
              Effect.sync(() => {
                failedForFirst.set(key, LoadDefect.fromServer(at.route.id))
              }),
            Failure: ({ error }) =>
              Effect.map(decoded(Schema.toCodecJson(asked.source.definition.error), error), (error) => {
                for (const failure of Option.toArray(error)) failedForFirst.set(key, new LoadFailed({ routeId: at.route.id, error: failure }))
              }),
            Success: ({ value }) =>
              Effect.flatMap(decoded(Schema.toCodecJson(asked.source.definition.success), value), Option.match({
                onNone: () => Effect.void,
                onSome: (value) =>
                  Effect.gen(function*() {
                    yield* adopt(key, asked, { entry, receivedAt }, value, Option.none())
                    shippedForFirst.add(key)
                    yield* adoptResourcesOf(entries, receivedAt, at, value)
                  }),
              })),
          }),
      })
    }

    const adoptFirst = (shipped: Shipped) =>
      Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
        Effect.forEach(
          Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []),
          (at) => adoptLevel(shipped, at),
          { discard: true },
        ))

    /** What the server is still loading for the first screen: reserved, and each taken
     * as it arrives in the same response, from its render and its session only. */
    const reserveLate = Effect.fnUntraced(function*(shipped: Shipped) {
      for (const { key } of shipped.pending ?? []) {
        reserved.set(key, { arrived: yield* Deferred.make<Option.Option<Received>>(), version: yield* store.version(key) })
      }
      const take = (late: ReceivedLate) =>
        Effect.suspend(() =>
          Option.match(
            Option.filter(Option.fromUndefinedOr(reserved.get(late.entry.key)), () =>
              late.render === shipped.render && late.identity === MutableRef.get(identity)),
            {
              onNone: () => Effect.void,
              onSome: (reservation) =>
                Effect.flatMap(Clock.currentTimeMillis, (now) =>
                  Deferred.succeed(reservation.arrived, Option.some({
                    entry: late.entry,
                    receivedAt: Option.some(late.receivedAt ?? now),
                  }))),
            },
          )
        )
      // Once the response has ended (or was cut, or this session is no longer the one it
      // was for), what never came is released, and loaded as any other.
      yield* Effect.forkIn(
        detached(Stream.runForEach(shipped.late ?? Stream.empty, take).pipe(Effect.ignoreCause, Effect.ensuring(releaseReserved))),
        scope,
      )
    })

    // Shipped for another session (the page was rendered for Alice, Bob is here now): left out.
    for (const shipped of Option.toArray(Option.filter(Option.fromUndefinedOr(options.hydrate), (shipped) => shipped.identity === MutableRef.get(identity)))) {
      yield* Effect.when(adoptFirst(shipped), Effect.succeed(shipped.entries.length + (shipped.initialData ?? []).length > 0))
      yield* Effect.when(reserveLate(shipped), Effect.succeed((shipped.pending ?? []).length > 0))
    }

    // The first screen of the document. With data its entry kept (a reload, a
    // traversal into a fresh document) that is drawn at once and loaded again
    // behind it, so the router waits for it here: nothing reaches the network.
    // With nothing kept (an address typed or followed from elsewhere) the router
    // starts on the Loading screen, which an outlet draws as the route's
    // loadingView, and the data replaces it when it comes.
    // Numbered before the history was listened to (`firstId`): whatever came after it is newer.
    const firstDrawn = yield* Deferred.make<void>()
    yield* Effect.addFinalizer(() => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.interrupt(firstDrawn)))

    const first = decideAs({ ...ownRequest(backend.activation()), url: initialUrl, initial: true }, firstId).pipe(
      Effect.flatMap(rendering),
      // The server's no-store answers were for this decision alone: they go however it ends.
      Effect.onExit((exit) => Effect.andThen(Effect.sync(() => onceForFirst.clear()), Deferred.done(firstDrawn, exit))),
    )
    // Kept: in the entry, or in the store's storage (a reload over sessionStorage
    // or localStorage). Either is drawn without the network, so it is waited for.
    /** Whether every level of the first screen's branch can be drawn without the network. */
    const branchAtHand = Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
      Effect.forEach(Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []), (at) => {
        const key = dataKeyOf(at, initialUrl)
        return Bool.match(onceForFirst.has(key) || failedForFirst.has(key), {
          onTrue: () => Effect.succeed(true),
          onFalse: () =>
            Option.match(dataCodecOf(at, initialUrl), {
              onNone: () => Effect.succeed(false),
              onSome: (codec) => store.holds(key, codec),
            }),
        })
      })).pipe(Effect.map(Arr.every((held) => held)))
    const kept = yield* Option.match(Option.filter(yield* match(routes, initialUrl), isDecoded), {
      onNone: () => Effect.succeed(false),
      onSome: (found) =>
        Effect.gen(function*() {
          return Option.isSome(yield* keptData(found, initialUrl, backend.currentState())) ||
            // Its failure, shipped by a server's render: drawn without the network too.
            failedForFirst.has(dataKeyOf(found, initialUrl)) ||
            // The server's no-store answer, with every level of the branch at hand: the
            // first screen is decided from them, so the first drawing is that screen.
            (onceForFirst.has(dataKeyOf(found, initialUrl)) && (yield* branchAtHand)) ||
            // In the store already (hydrated from a server's render), or in its storage.
            ((found.route.persists || Option.isSome(queryAt(found, initialUrl))) &&
              (yield* store.holds(dataKeyOf(found, initialUrl), Option.getOrUndefined(dataCodecOf(found, initialUrl)))))
        }),
    })
    yield* Bool.match(kept, {
      onTrue: () => first,
      // Not waited for: it outlives the span the router is made under.
      onFalse: () => Effect.forkIn(detached(first), scope),
    })

    // Another session (Bob where Alice was, without a navigation): nothing of Alice's is
    // shown a moment longer. The store moves to Bob's (her loads under way interrupted,
    // so a late answer is never written), the screen of the address goes to its loading
    // state at once, and is decided again for Bob, as a reload would.
    /** A screen with nothing of the session before: one that had data waits for it again. */
    const cleared = Screen.match({
      Ready: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
      Failed: (screen): ScreenData => ({ _tag: "Loading", screenId: nextScreen(), href: screen.href, routeId: screen.routeId, params: screen.params, search: screen.search }),
      Loading: (screen): ScreenData => screen,
      Invalid: (screen): ScreenData => screen,
      NotFound: (screen): ScreenData => screen,
    })
    const onIdentity = Effect.fn("Router.onIdentity")(function*(next: string) {
      yield* Effect.when(
        Effect.gen(function*() {
          MutableRef.set(identity, next)
          // What a server's render answered was for the session before.
          onceForFirst.clear()
          // What guards let open was for the session before: they run again. What a
          // server's render was still sending was for it too: released, never adopted.
          const previous = generation()
          const nextGeneration = yield* newGeneration
          MutableRef.set(generations, nextGeneration)
          byIntent.clear()
          bySource.clear()
          yield* publish({ screen: cleared(now().screen), actions: {}, runs: [], pending: null, origin: null, linkFailure: null })
            .pipe(Effect.catchCause(reportDrawFailure))
          // The new session is ready only once its store is its own; what waits for it is
          // told how that ended, a failure too. A cleanup of the session before that fails
          // is logged: it does not keep the new one from starting.
          yield* Effect.gen(function*() {
            yield* Scope.close(previous.scope, Exit.interrupt())
              .pipe(Effect.catchCause(reportBackground("The session before could not be cleaned up")))
            yield* releaseReserved
            yield* FiberSet.clear(screenFibers)
            reserved.clear()
            yield* store.rotate(next)
          }).pipe(Effect.onExit((exit) => Deferred.done(nextGeneration.ready, exit)))
          const request = ownRequest("reload")
          const id = nextNavigation()
          yield* Effect.forkIn(Effect.flatMap(counted(decideAs(request, id)), rendering), nextGeneration.scope)
        }),
        Effect.sync(() => next !== MutableRef.get(identity)),
      )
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

    // Every route of the tree, the one the router's state and errors are typed by, its
    // layouts marked.
    type Tree = Rt | AsLayout<Layouts>
    /** The latest run a source sent, if it sent one. */
    const sourceRun = (state: State, source: unknown): Option.Option<ActionRunData> =>
      Option.flatMap(Option.fromNullishOr(source), (source) => Arr.findFirst(state.runs, (run) => run.source === source))
    // The state handed out: the router's own, read typed by the routes that made it.
    const typed = (state: State) => unsafeCoerce<RouterState<Tree>>(state)
    // A run, read typed by the action of the route it names: null, as a view is handed
    // it, when there is none.
    const typedRun = (run: Option.Option<ActionRunData>) => unsafeCoerce<ActionRunOf<Tree> | null>(Option.getOrNull(run))
    // An action's error, typed by the action that failed with it.
    const typedActionError = (error: ActionErrorData | RouteNotFound) =>
      unsafeCoerce<ActionError<ActionErrorOf<Tree>> | RouteNotFound>(error)

    /** A navigation `router.navigate` starts and waits for, by the token it sends with it. */
    const asked = (url: URL, history: "push" | "replace", key: Option.Option<string>) =>
      Effect.gen(function*() {
        const token = `navigation:${MutableRef.incrementAndGet(tokenCount)}`
        const deferred = yield* Deferred.make<Committed | DocumentLoad, NavigationAborted | OriginErrorData>()
        MutableHashMap.set(tokens, token, { token, deferred, href: address(url), attempt: 0 })
        return yield* Effect.suspend(() => {
          navigateBackend(url, history, { token, key: Option.getOrNull(key) })
          return Deferred.await(deferred)
        }).pipe(
          Effect.ensuring(Effect.sync(() => MutableHashMap.remove(tokens, token))),
          // A load error the navigation's own route failed with, typed by it.
          Effect.mapError((error) => unsafeCoerce<NavigationAborted | OriginError<ErrorOf<Tree>>>(error)),
        )
      })

    const router: Router<Tree> = {
      tree: unsafeCoerce<RouteTree<Tree, unknown, unknown, AnyRoute>>(options.routes),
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
        return yield* Matching.value({
          closed: scope.state._tag === "Closed",
          fragment: changesFragment(backend.currentUrl(), url),
          document: !claims(url),
        }).pipe(
          Matching.when({ closed: true }, (): Effect.Effect<Committed | DocumentLoad, NavigationAborted | OriginError<ErrorOf<Tree>>> =>
            Effect.fail(new NavigationAborted({ href }))),
          Matching.when({ fragment: true }, () => navigateFragment(url, history)),
          // Not the router's: the browser loads it as a document.
          Matching.when({ document: true }, () =>
            Effect.sync((): DocumentLoad => {
              backend.navigate(url.href, { history, info: {} })
              return { _tag: "DocumentLoad", href }
            })),
          Matching.orElse(() => asked(url, history, Option.fromUndefinedOr(key))),
        )
      }),
      back: Effect.sync(() => backend.traverse(-1)),
      forward: Effect.sync(() => backend.traverse(1)),
      reload: Effect.sync(() => backend.reload({})),
      link: (state, raw, key) => {
        const href = address(new URL(raw, backend.currentUrl()))
        const same = (pending: Pending) => pending.href === href && (key === undefined || pending.key === key)
        // Under way wins: a link being followed again says so, not how it went before.
        return Bool.match(Option.exists(Option.fromNullOr(state.pending), same), {
          onTrue: () => ({ _tag: "Loading", href }) as const,
          onFalse: () =>
            Option.match(Option.filter(Option.fromNullOr(state.linkFailure), same), {
              onNone: () => ({ _tag: "Idle", href }) as const,
              onSome: ({ error }) => ({ _tag: "Failed", href, error }) as const,
            }),
        })
      },
      submit: (raw, formData, source = null) =>
        Effect.suspend(() => {
          const url = new URL(raw, backend.currentUrl())
          return Option.match(intentOf(formData), {
            onNone: () => Effect.fail(new RouteNotFound({ href: address(url) })),
            onSome: (intent) => runAction(url, intent, formData, Option.none(), source).pipe(Effect.mapError(typedActionError)),
          })
        }),
      actionOf: (state, source) => typedRun(sourceRun(state, source)),
      actionState: (source) => Effect.sync(() => typedRun(sourceRun(now(), source))),
      onAction: (source, listener) => {
        const last = MutableRef.make(sourceRun(now(), source))
        listener(typedRun(MutableRef.get(last)))
        const drawer = (state: State) => {
          const run = sourceRun(state, source)
          // Told once: a state that leaves the run as it was says nothing.
          if (Option.getOrNull(run) !== Option.getOrNull(MutableRef.getAndSet(last, run))) listener(typedRun(run))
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
          return runAction(new URL(raw, backend.currentUrl()), intent, formData, Option.some(route), null).pipe(
            Effect.map((result) => unsafeCoerce<ActionResultOf<typeof route, typeof intent>>(result)),
            Effect.mapError((error) => unsafeCoerce<ActionError<ActionFailureOf<typeof route, typeof intent>> | RouteNotFound>(error)),
          )
        }),
      store,
      firstScreen: Deferred.await(firstDrawn),
      redirected: () => Option.getOrNull(MutableRef.get(firstRedirect)),
      forScreen: (effect) => FiberSet.run(screenFibers, effect),
    }
    return router
  }).pipe(Effect.withSpan("Router.make"))

/**
 * A router with an identity of its own in the graph: a service class, typed by its
 * tree, that whoever needs it asks for (`yield* Shop`) without its pages. Two routers
 * of one graph have two ids, of one tree or of two. `layer` builds it on its own, with
 * nothing drawing it (a test, a process with no document); on the web,
 * `WebRouter.define({ router: Shop, pages })` mounts it with its views.
 *
 * ```ts
 * class Shop extends Router.Service<Shop>()("app/Shop", Route.tree([
 *   { path: "/", route: catalog },
 *   { path: "/products/:id", route: product },
 * ])) {}
 * ```
 */
export interface ServiceClass<Self, Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>
  extends Context.ServiceClass<Self, Id, Router<Rt | AsLayout<Layouts>>>
{
  /** Its routes, each at its path. */
  readonly tree: RouteTree<Rt, Services, Reads, Layouts>
  /** The router on its own, closed with the Layer's scope. */
  readonly layer: Layer.Layer<Self, InvalidRoutes, Navigation | Store | SessionIdentity | Services>
}

export const Service = <Self>() =>
<const Id extends string, Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute>(
  id: Id,
  tree: RouteTree<Rt, Services, Reads, Layouts>,
): ServiceClass<Self, Id, Rt, Services, Reads, Layouts> => {
  const Base = Context.Service<Self, Router<Rt | AsLayout<Layouts>>>()(id)
  return class extends Base {
    static readonly tree = tree
    static readonly layer = Layer.effect(Base, make({ routes: tree }))
  }
}

export const Router = { make, Service }
