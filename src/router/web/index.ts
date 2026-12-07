/**
 * The web: draws the router's screens into the document, each route by its page,
 * and moves between them in View Transitions. `WebRouter.layer` (Effect) and
 * `start` (Promises) put it all together; what they are made of is in `./advanced`.
 * Its data are schemas first, each exported with the type derived from it.
 */
export { Motion, MotionInput, MotionSchema, Side, Timing } from "./Motion"
export * as Page from "./Page"
export { InvalidPages } from "./Page"
export { BrowserNavigation, CommitMode, NavigationUnsupported } from "../navigation/Browser"
export { resubmit } from "./Outlet"
export { AppDisposed, NavigationMode, RootNotFound, RoutesMismatch, start, StartError, Storage, WebRouter } from "./WebRouter"
export type { App, NavigateError, Options, StartOptions, TreeOf } from "./WebRouter"
export { PageInfo, SubmitStatus } from "./View"
export type { ErrorViewProps, FrameProps, LinkStateOptions, ReadyProps, View, ViewProps, ViewTools } from "./View"
