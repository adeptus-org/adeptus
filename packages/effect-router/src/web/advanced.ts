/**
 * What `WebRouter.layer` is made of, for a renderer put together by hand: the outlet
 * that draws the screens, the transitions that are the core's Renderer, the views
 * table the two read, and the `Dom` both draw in.
 */
export { Dom } from "../dom/Dom"
export type { DomShape } from "../dom/Dom"
export { Outlet } from "../dom/outlet/Outlet"
export type { OutletOptions } from "../dom/outlet/Outlet"
export * as Transitions from "./Transitions"
export * as Views from "../screen/view/Views"
export type { DrawnRoute, Lazy, RouteView, RouteViews, Slot, ViewInput } from "../screen/view/View"
export type { Views as ViewsTableOf } from "../screen/view/ViewRegistry"
export * as defaults from "../screen/view/defaults"
