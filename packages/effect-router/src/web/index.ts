/**
 * The web: draws the router's screens into the document, each route by its page,
 * and moves between them in View Transitions. `WebRouter.define` declares the app
 * (its routes, a page for each, its screens); `WebRouter.layer` (Effect) and `start`
 * (Promises) mount it; what they are made of is in `./advanced`.
 * Its data are schemas first, each exported with the type derived from it.
 */
export { Motion, MotionInput, MotionSchema, Side, Timing } from "./Motion"
export * as Page from "./Page"
export { ForeignViews, InvalidPages } from "./Page"
export { BrowserNavigation, CommitMode, NavigationUnsupported } from "../navigation/BrowserMode"
export { resubmit } from "./Outlet"
export { AppDisposed, MountError, NavigationMode, NoDocument, PlatformError, RootNotFound, start, StartError, WebRouter } from "./WebRouter"
export type { App, Definition, NavigateError, Options, PagesOf, Platform, PlatformOptions, RoutesOfApp, Screens, StartOptions } from "./WebRouter"
export { Dom } from "./Dom"
export { described, dom } from "../renderer/ViewFunctions"
export { PageInfo, SubmitStatus } from "./View"
export type { DescribedView, DomView, Draw, ErrorViewProps, FrameProps, LinkStateOptions, ReadyProps, View, ViewInput, ViewProps, ViewTools } from "./View"
