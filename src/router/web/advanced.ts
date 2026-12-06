/**
 * What `WebRouter.layer` is made of, for a renderer put together by hand: the outlet
 * that draws the screens, the transitions that are the core's Renderer, and the views
 * table the two read.
 */
export { Outlet } from "./Outlet"
export type { OutletOptions } from "./Outlet"
export * as Transitions from "./Transitions"
export * as Views from "./View"
export type { DrawnRoute, Lazy, RouteView, RouteViews, Slot, ViewInput, Views as ViewsTableOf } from "./View"
export * as defaults from "./defaults"
