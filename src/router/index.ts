/**
 * The router's core: what an address is, what it loads, and the router that decides
 * each navigation. Nothing here touches the document, so a server can import the
 * routes. What draws the screens is `./web`; the layers under the router (the history,
 * the store, the Renderer port) are in `./advanced`.
 */
export * from "./core/errors"
export { NavigationUnsupported } from "./navigation/Navigation"
export { Route } from "./core/Route"
export type {
  ActionFailureOf,
  ActionResultOf,
  ActionsOf,
  AnyRoute,
  CommitWhen,
  DataOf,
  DefinedRoute,
  ErrorOf,
  ErrorPlacement,
  IntentOf,
  LinkStatus,
  LoadContext,
  ParamsOf,
  ResourcesOf,
  ResourceState,
  RoutesOf,
  SearchOf,
  ServicesOf,
  VisitTypeOf,
} from "./core/Route"
export { Router } from "./core/Router"
export type {
  ActionRun,
  ActionRunOf,
  Committed,
  DocumentLoad,
  LayoutScreenOf,
  LayoutsOf,
  LinkState,
  OriginError,
  Router as RouterService,
  RouterOptions,
  RouterState,
  Screen,
  Source,
} from "./core/Router"
export type { CacheKey } from "./core/Store"
