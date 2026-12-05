/**
 * The router's core and its history: what an address is, what it loads, where the
 * data is kept, and the Navigation API under it. What draws the screens is apart:
 * `./web` for the document.
 */
export * from "./core/errors"
export { NavigationUnsupported } from "./navigation/Navigation"
export { Route } from "./core/Route"
export type {
  AnyRoute,
  CommitWhen,
  DataOf,
  DefinedRoute,
  ErrorOf,
  ErrorPlacement,
  LinkStatus,
  LoadContext,
  ParamsOf,
  ResourcesOf,
  ResourceState,
  RoutesOf,
  ServicesOf,
  VisitTypeOf,
} from "./core/Route"
export { Router } from "./core/Router"
export type { Committed, DocumentLoad, LinkState, Router as RouterService, RouterOptions, RouterState, Screen, Source } from "./core/Router"
export * as Navigation from "./navigation/Navigation"
export * as Store from "./core/Store"
export * as Freshness from "./core/Freshness"
export * as Renderer from "./core/Renderer"
