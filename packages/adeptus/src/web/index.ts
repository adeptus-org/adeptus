/**
 * The web: draws the router's screens into the document, each route by its page,
 * and moves between them in View Transitions. `WebRouter.define` declares the app
 * (its routes, a page for each, its screens); `WebRouter.layer` (Effect) and `start`
 * (Promises) mount it; what they are made of is in `./advanced`.
 * Its data are schemas first, each exported with the type derived from it.
 */
export { Motion, MotionInput, MotionSchema, Side, Timing } from "../screen/page/Motion"
export * as Page from "../dom/Page"
export * as Form from "../dom/Form"
export { InvalidPublicConfig, PublicConfig } from "./PublicConfig"
export type {
  ConfigInput,
  ConfigSchema,
  ConfigServiceClass,
  EncodedPublicConfig,
  ReadDocumentOptions,
} from "./PublicConfig"
export { ForeignViews, InvalidPages } from "../screen/page/Page"
export { BrowserNavigation, CommitMode, NavigationUnsupported } from "../navigation/browser/BrowserMode"
export { resubmit } from "../dom/view/ViewStatus"
export { MountError, NavigationMode, NoDocument, PlatformError, RootNotFound, StartError, WebRouter } from "./WebRouter"
export { PrefetchMode } from "./Prefetch"
export { App, AppDisposed, start } from "./Start"
export type { Definition, Options, PagesOf, Platform, PlatformOptions, RoutesOfApp, Screens } from "./WebRouter"
export type { NavigateError, StartOptions } from "./Start"
export { Dom } from "../dom/Dom"
export { described, dom } from "../renderer/view/ViewFunctions"
export {
  NavigationFailure,
  NavigationStatus,
  Navigator,
  RefreshStatus,
  RouterStatus,
} from "../renderer/view/NavigationServices"
export type { BuiltinViewServices, NavigatorShape, RouterStatusShape } from "../renderer/view/NavigationServices"
export { PageInfo, SubmitStatus } from "../renderer/view/View"
export type { DescribedView, DomView, Draw, FollowOptions, LinkStateOptions, View } from "../renderer/view/View"
export type { ErrorViewProps, FrameProps, ReadyProps, ViewProps, ViewTools } from "../dom/DomView"
export type { ViewInput } from "../screen/view/View"
