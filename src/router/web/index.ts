/**
 * The web: draws the router's screens into the document, each route by its page,
 * and moves between them in View Transitions. `WebRouter.layer` (Effect) and
 * `start` (Promises) put it all together; what they are made of is in `./advanced`.
 */
export { Motion } from "./Motion"
export type { MotionInput } from "./Motion"
export * as Page from "./Page"
export { InvalidPages } from "./Page"
export { resubmit } from "./Outlet"
export { RootNotFound, start, WebRouter } from "./WebRouter"
export type { App, NavigateError, NavigationMode, Options, StartError, StartOptions, Storage, TreeOf } from "./WebRouter"
export type { ErrorViewProps, FrameProps, ReadyProps, SubmitStatus, View, ViewProps, ViewTools } from "./View"
