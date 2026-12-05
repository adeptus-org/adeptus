/**
 * The web renderer: draws the router's screens into the document, each route by the
 * views given for it, and moves between them in View Transitions. It reads the
 * router's state and never touches the history.
 */
export { Motion } from "./Motion"
export type { MotionInput } from "./Motion"
export { Outlet } from "./Outlet"
export type { OutletOptions } from "./Outlet"
export * as Transitions from "./Transitions"
export * as Views from "./View"
export type { ErrorViewProps, RouteViews, View, ViewProps, ViewTools } from "./View"
