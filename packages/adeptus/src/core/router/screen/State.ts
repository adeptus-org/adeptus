import { Schema } from "effect"
import { CacheSource } from "../../store/Store"
import { DataKey, MatchId, NavigationId, RouteId, RunId, ScreenId } from "../../Ids"
import { ActionError, InvalidRouteParams, InvalidSearch, LoadError, RouteNotFound, ViewUnavailable } from "../../errors"
import { FormFields, ResourceState, Values } from "../../route/Route"
import type {
  ActionErrorOf,
  ActionFailureOf,
  ActionResultOf,
  AnyRoute,
  IdOf,
  DataOf,
  Chain,
  DecodedMatch,
  ErrorOf,
  IntentOf,
  ParamsOf,
  ResourcesOf,
  SearchOf,
} from "../../route/Route"

/** A resource's state as the router keeps it: its value and error `unknown`. */
export const ResourceData = ResourceState(Schema.Unknown)

// What is on screen ---------------------------------------------------------
//
// Each piece of the router's state is a schema first, its type derived from it.
// A schema of the router's cannot know the app's types (a route's params, query,
// data, errors): there it holds the data and errors as `unknown` and the params and
// query as `Values` (decoded fields by name), which is what decoding it from outside
// gives, and the type the app reads is the schema's type with those fields typed by
// the routes (`Typed`).

/** A schema's type with some of its fields typed more closely. */
export type Typed<S, T> = Omit<S, keyof T> & T

/** Why the data of a part on screen could not be loaded again behind it: the part still
 * shows what it had. Absent once it is asked for again, or loaded. */
const refreshError = /*#__PURE__*/ Schema.optional(LoadError)

/** A layout around the page: its data, kept in place while the page under it changes.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const LayoutScreen = /*#__PURE__*/ Schema.Struct({
  routeId: RouteId,
  /** The match it was drawn for: another for each visit, the same while it stays. */
  matchId: MatchId,
  /** The store key for its data: a change to it reaches the layout. */
  key: DataKey,
  params: Values,
  /** Its query, decoded with its own `search` schema. */
  search: Values,
  data: Schema.Unknown,
  /** Its resources, each with its own state, as a page's. */
  resources: /*#__PURE__*/ Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
  /** A layout with a Layer must also match its decoded params to keep its services. */
  scoped: Schema.Boolean,
  refreshError,
})
export type LayoutScreen = typeof LayoutScreen.Type

/** A layout around the page, typed by its route: narrowing on `routeId` gives its
 * own params, query, data and resources.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type LayoutScreenOf<R> = R extends AnyRoute
  ? Typed<
      LayoutScreen,
      {
        readonly routeId: IdOf<R>
        readonly params: ParamsOf<R>
        readonly search: SearchOf<R>
        readonly data: DataOf<R>
        readonly resources: ResourcesOf<R>
      }
    >
  : never

/** The routes of the tree that are layouts, as its tree marks them (`AsLayout`): any
 * of them for a router typed by its routes alone.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type LayoutsOf<Rt> = [Extract<Rt, { readonly "~layout": true }>] extends [never]
  ? Rt
  : Extract<Rt, { readonly "~layout": true }>

/** A layout of the tree on screen: typed by its route, or erased for a router of
 * any routes (`AnyRoute`, which says nothing of its types). */
type LayoutEntry<All> = [All] extends [{ readonly "~types": unknown }] ? LayoutScreenOf<LayoutsOf<All>> : LayoutScreen

const screen = {
  /** Changes when another screen is drawn, and stays when the same one is updated in place. */
  screenId: ScreenId,
  href: Schema.String,
}

/** A route's screen while its data loads (an `immediate` commit, a first screen).
 *
 * @since 0.1.0
 * @category Navigation
 */
export const LoadingScreen = /*#__PURE__*/ Schema.TaggedStruct("Loading", {
  ...screen,
  routeId: RouteId,
  params: Values,
  search: Values,
  /** The layouts around it that are ready already, outermost first: those of the
   * screen it replaced that its address shares. They stay drawn, and the loading view
   * goes inside the innermost of them. A first screen has none. */
  layouts: /*#__PURE__*/ Schema.Array(LayoutScreen),
})

/** A route's screen with its data.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const ReadyScreen = /*#__PURE__*/ Schema.TaggedStruct("Ready", {
  ...screen,
  /** The match its page was drawn for: another for each visit, the same while the
   * screen is updated in place. */
  matchId: MatchId,
  /** The store key for this screen's data: a change to it reaches the screen. */
  key: DataKey,
  routeId: RouteId,
  params: Values,
  /** The query, decoded with the route's `search` schema. */
  search: Values,
  data: Schema.Unknown,
  /** The layouts around the page, outermost first. */
  layouts: /*#__PURE__*/ Schema.Array(LayoutScreen),
  /** Each resource's own state: they arrive after the screen is drawn. */
  resources: /*#__PURE__*/ Schema.Record(Schema.String, ResourceState(Schema.Unknown)),
  refreshError,
})

/** A route's screen whose load failed at the destination, or whose views could not
 * be had by a navigation that could not wait at its origin (Back, a reload, an
 * `immediate` commit): a Ready screen always has its data and its views.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const FailedScreen = /*#__PURE__*/ Schema.TaggedStruct("Failed", {
  ...screen,
  routeId: RouteId,
  params: Values,
  search: Values,
  error: /*#__PURE__*/ Schema.Union([LoadError, ViewUnavailable]),
  /** The layouts that loaded: the error is drawn inside the innermost of them. */
  layouts: /*#__PURE__*/ Schema.Array(LayoutScreen),
})

/** A route's screen whose address does not decode.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const InvalidScreen = /*#__PURE__*/ Schema.TaggedStruct("Invalid", {
  ...screen,
  routeId: RouteId,
  error: /*#__PURE__*/ Schema.Union([InvalidRouteParams, InvalidSearch]),
})

/** An address no route matches.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const NotFoundScreen = /*#__PURE__*/ Schema.TaggedStruct("NotFound", {
  ...screen,
  routeId: Schema.Null,
  error: RouteNotFound,
})

/** Any screen, as a schema: what decodes one from outside, its route's types `unknown`.
 * A tagged union: `Screen.match` asks for every kind of screen, and `Screen.isAnyOf`
 * tells some of them apart, so no reader of a screen compares its `_tag` by hand.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Screen = /*#__PURE__*/ Schema.Union([
  LoadingScreen,
  ReadyScreen,
  FailedScreen,
  InvalidScreen,
  NotFoundScreen,
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))

/** The layouts around a screen's page, outermost first: only a screen whose layouts
 * loaded has any, or a loading one those it kept. The one place that says which
 * screens those are. */
export const layoutsOf: (screen: typeof Screen.Type) => ReadonlyArray<LayoutScreen> = Screen.match({
  Ready: (screen) => screen.layouts,
  Failed: (screen) => screen.layouts,
  Loading: (screen) => screen.layouts,
  Invalid: () => [],
  NotFound: () => [],
})

type ScreenOf<Rt, All> = Rt extends AnyRoute
  ? | Typed<
        typeof LoadingScreen.Type,
        {
          readonly routeId: IdOf<Rt>
          readonly params: ParamsOf<Rt>
          readonly search: SearchOf<Rt>
          readonly layouts: ReadonlyArray<LayoutEntry<All>>
        }
      >
    | Typed<
        typeof ReadyScreen.Type,
        {
          readonly routeId: IdOf<Rt>
          readonly params: ParamsOf<Rt>
          readonly search: SearchOf<Rt>
          readonly data: DataOf<Rt>
          readonly layouts: ReadonlyArray<LayoutEntry<All>>
          readonly resources: ResourcesOf<Rt>
        }
      >
    | Typed<
        typeof FailedScreen.Type,
        {
          readonly routeId: IdOf<Rt>
          readonly params: ParamsOf<Rt>
          readonly search: SearchOf<Rt>
          readonly error: (LoadError<ErrorOf<Rt>> & LoadError<ErrorOf<All>>) | ViewUnavailable
          readonly layouts: ReadonlyArray<LayoutEntry<All>>
        }
      >
    | Typed<typeof InvalidScreen.Type, { readonly routeId: IdOf<Rt> }>
  : never

/** A screen per route: the schema's type, narrowing on `_tag` and `routeId` to the
 * route's own params, data, resources and errors, with no cast.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type Screen<Rt extends AnyRoute> = ScreenOf<Rt, Rt> | typeof NotFoundScreen.Type

const linkFields = { href: Schema.String, key: /*#__PURE__*/ Schema.NullOr(Schema.String) }

/** The navigation whose data is loading while the URL has not moved: its address
 * (`href`), the `key` it was started with, and its id. Cleared when it ends.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Pending = /*#__PURE__*/ Schema.Struct({
  ...linkFields,
  /** The navigation it belongs to: only that one clears it. */
  id: NavigationId,
})
export type Pending = typeof Pending.Type

/** Why a navigation that waited for its data did not happen: its load failed, or
 * the renderer could not get ready to draw it.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const OriginError = /*#__PURE__*/ Schema.Union([LoadError, ViewUnavailable])
/** The schema's type, with the routes' own load errors.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type OriginError<E> = LoadError<E> | ViewUnavailable

/** The last navigation that failed at its origin.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const LinkFailure = /*#__PURE__*/ Schema.Struct({ ...linkFields, error: OriginError })
export type LinkFailure<E> = Typed<typeof LinkFailure.Type, { readonly error: OriginError<E> }>

/** Where a navigation is, seen from where it started.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const OriginPhase = /*#__PURE__*/ Schema.Literals(["pending", "committing", "failed"])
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
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Origin = /*#__PURE__*/ Schema.Struct({
  id: NavigationId,
  phase: OriginPhase,
  href: Schema.String,
  key: /*#__PURE__*/ Schema.NullOr(Schema.String),
  source: Schema.Unknown,
  error: /*#__PURE__*/ Schema.NullOr(OriginError),
})
export type Origin<E> = Typed<typeof Origin.Type, { readonly error: OriginError<E> | null }>

/** Where the data on screen came from: a cache read's source, or the entry's snapshot.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Source = /*#__PURE__*/ Schema.Literals([...CacheSource.literals, "persisted", "placeholder"])
export type Source = typeof Source.Type

/** Where an action's run is: `pending` while it runs, `done` with its result, or
 * `error` with what it failed with.
 *
 * @since 0.1.0
 * @category Actions
 */
export const ActionRunStatus = /*#__PURE__*/ Schema.Literals(["pending", "done", "error"])
export type ActionRunStatus = typeof ActionRunStatus.Type

/** An action of a page: running, or what became of it the last time it ran.
 *
 * @since 0.1.0
 * @category Actions
 */
export const ActionRun = /*#__PURE__*/ Schema.Struct({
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
  /** Only a completed run has a result. It stays local to the router. */
  result: /*#__PURE__*/ Schema.optionalKey(Schema.Unknown),
  error: /*#__PURE__*/ Schema.NullOr(ActionError),
})
/** The schema's type, with the action's own error.
 *
 * @since 0.1.0
 * @category Actions
 */
export type ActionRun<E> = Typed<typeof ActionRun.Type, { readonly error: ActionError<E> | null }>

/** A run of one action of one route, typed by it: narrowing on `routeId` and
 * `intent` gives the error and result of that action.
 *
 * @since 0.1.0
 * @category Actions
 */
export type ActionRunOf<Rt> = Rt extends AnyRoute & { readonly "~types": unknown }
  ? {
      readonly [K in IntentOf<Rt>]: Typed<
        typeof ActionRun.Type,
        {
          readonly routeId: IdOf<Rt>
          readonly intent: K
          readonly error: ActionError<ActionFailureOf<Rt, K>> | null
        }
      > &
        (
          | { readonly status: "done"; readonly result: ActionResultOf<Rt, K> }
          | { readonly status: "pending" | "error"; readonly result?: never }
        )
    }[IntentOf<Rt>]
  : Rt extends AnyRoute
    ? typeof ActionRun.Type
    : never

/** The router's state, as a schema: what decodes it from outside (a devtool, a
 * test), the routes' own types `unknown` (their params and query, `Values`).
 *
 * @since 0.1.0
 * @category Navigation
 */
export const RouterState = /*#__PURE__*/ Schema.Struct({
  actions: /*#__PURE__*/ Schema.Record(Schema.String, ActionRun),
  runs: /*#__PURE__*/ Schema.Array(ActionRun),
  screen: Screen,
  /** The navigation that owns the displayed screen, retained through late resource updates. */
  navigation: /*#__PURE__*/ Schema.optionalKey(NavigationId),
  pending: /*#__PURE__*/ Schema.NullOr(Pending),
  linkFailure: /*#__PURE__*/ Schema.NullOr(LinkFailure),
  origin: /*#__PURE__*/ Schema.NullOr(Origin),
  source: Source,
})

/** The schema's type, typed by the routes.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface RouterState<Rt extends AnyRoute> extends Typed<
  typeof RouterState.Type,
  {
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
  }
> {}

/** How a link to an address is doing: nothing under way, loading, or failed at its
 * origin, with what it failed with.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const LinkState = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Idle", { href: Schema.String }),
  /*#__PURE__*/ Schema.TaggedStruct("Loading", { href: Schema.String }),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", { href: Schema.String, error: OriginError }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
type LinkStateData = typeof LinkState.Type
/** The schema's type, with the routes' own load errors.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type LinkState<E> =
  | Exclude<LinkStateData, { readonly _tag: "Failed" }>
  | Typed<Extract<LinkStateData, { readonly _tag: "Failed" }>, { readonly error: OriginError<E> }>

/** What `router.navigate` succeeds with when its screen was committed at `href`.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Committed = /*#__PURE__*/ Schema.TaggedStruct("Committed", { href: Schema.String })
export type Committed = typeof Committed.Type

/** The address is not the router's: the browser loads it as a document.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const DocumentLoad = /*#__PURE__*/ Schema.TaggedStruct("DocumentLoad", { href: Schema.String })
export type DocumentLoad = typeof DocumentLoad.Type

// The router keeps its state as its schemas have it, the routes' own types erased:
// the state handed out (snapshot, subscribe, state) is the same value, read typed by
// the routes, which is the one place it is told it is.
export type State = typeof RouterState.Type
/** The exact publication that failed a pending navigation at its origin. */
export type FailedNavigationState = State & { readonly linkFailure: NonNullable<State["linkFailure"]> }
export type ScreenData = typeof Screen.Type
export type ReadyData = typeof ReadyScreen.Type
export type LoadingData = typeof LoadingScreen.Type
export type ActionRunData = typeof ActionRun.Type
export type LoadErrorData = typeof LoadError.Type
export type OriginErrorData = typeof OriginError.Type
export type ActionErrorData = typeof ActionError.Type
export type ResourceShown = typeof ResourceData.Type
/** A match the router loads: one whose address decoded, with the id the router gave
 * this match of it (`MatchId`), which every part of the screen drawn for it carries. */
export interface Found extends DecodedMatch {
  readonly matchId: MatchId
}
/** The page and the layouts an address leads to, each decoded one a match of its own. */
export type FoundChain = Chain<Found>
/** A part of a screen that holds data of its own: a layout, or the page. */
export type Part = LayoutScreen | ReadyData
