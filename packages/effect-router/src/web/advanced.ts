/**
 * What `WebRouter.layer` is made of, for a renderer put together by hand: the outlet
 * that draws the screens, the transitions that are the core's Renderer, the views
 * table the two read, and the `Dom` both draw in.
 */
export { Dom } from "../screen/Dom"
export type { DomShape } from "../screen/Dom"
export { Outlet } from "../screen/Outlet"
export type { OutletOptions } from "../screen/Outlet"
export * as Transitions from "./Transitions"
export * as Views from "../screen/Views"
export type { DrawnRoute, Lazy, RouteView, RouteViews, Slot, ViewInput } from "../screen/View"
export type { Views as ViewsTableOf } from "../screen/ViewRegistry"
export * as defaults from "../screen/defaults"
