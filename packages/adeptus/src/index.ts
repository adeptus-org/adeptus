/**
 * The router's core: what an address is, what it loads, and the router that decides
 * each navigation. Nothing here touches the document, so a server can import the
 * routes. What draws the screens is `./web`; the layers under the router (the history,
 * the store, the Renderer port) are in `./advanced`.
 *
 * Its data are schemas first, each exported with the type derived from it (the same
 * name for both). Where a type holds the app's own (a route's data, an action's
 * error), the schema holds `unknown` and the type is typed by the routes.
 */
export * from "./core/errors"
export { MatchId, NavigationId, RouteId, RunId, ScreenId } from "./core/Ids"
export {
  ActionFields,
  ActionStatus,
  CommitWhen,
  ErrorPlacement,
  FormFields,
  FreshnessMode,
  LinkStatus,
  Redirect,
  ResourceState,
  Route,
  Values,
} from "./core/route/Route"
export type {
  ActionFailureOf,
  ActionResultOf,
  ActionsOf,
  AnyRoute,
  DataOf,
  DefinedRoute,
  ErrorOf,
  HrefArgs,
  HrefInput,
  HrefError,
  Given,
  GivenAt,
  IntentOf,
  LayoutEntry,
  LoadContext,
  ParamsOf,
  QueryContext,
  ReadServicesIn,
  ReadServicesOf,
  ResourcesOf,
  RouteEntry,
  RoutesOf,
  RouteTree,
  RoutesOfTree,
  ServicesOfTree,
  ReadServicesOfTree,
  SearchOf,
  ServicesIn,
  ServicesOf,
  TreeEntry,
  TreeMatch,
  Matched,
  InvalidAddress,
  UnknownAddress,
  LayoutMatch,
  ValidEntries,
} from "./core/route/Route"
export type { MountedRoute } from "./core/route/Mount"
export { Router } from "./core/router/Router"
export { NavigationAttempt } from "./core/Navigation"
export type { Blocker } from "./core/Navigation"
export * as ActionState from "./core/router/actions/ActionState"
export {
  ActionRun,
  ActionRunStatus,
  Committed,
  DocumentLoad,
  FailedScreen,
  InvalidScreen,
  LayoutScreen,
  LinkFailure,
  LinkState,
  LoadingScreen,
  NotFoundScreen,
  Origin,
  OriginError,
  OriginPhase,
  Pending,
  ReadyScreen,
  RouterState,
  Screen,
  Source,
} from "./core/router/screen/State"
export type {
  Drawing as RouterDrawing,
  FirstScreenHost as RouterFirstScreen,
  Navigator as RouterNavigator,
  Router as RouterService,
  RouterOptions,
  ServiceClass as RouterClass,
} from "./core/router/Router"
export type { ActionRunOf, LayoutScreenOf, LayoutsOf } from "./core/router/screen/State"
export type { CacheKey } from "./core/store/Store"
export { ResourceDelivery, type RouteQuery } from "./core/query/RouteQuery"
export type { ParameterizedTag, QueryTag } from "./core/query/Tag"
/** The router's own queries: data loaded by its arguments and shared, kept in its store. */
export * as Query from "./core/query/Query"
/** Whose data the router holds: the app's session publishes it, the router follows it. */
export * as Session from "./core/Session"

export { FormAction, FormRequestError } from "./core/route/FormAction"
/** What a router did, as events a journal hears: for devtools and tests. */
export * as Journal from "./core/journal/index"
/** The way into a router for a tool: what devtools ask of it. */
export * as Inspector from "./core/inspector/index"
/** A recorded session played again, for tests. */
export * as Replay from "./core/replay/index"
