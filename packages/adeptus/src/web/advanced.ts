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
export * as Views from "../dom/Views"
export type { Lazy, Slot, ViewInput } from "../screen/view/View"
export type { DrawnRoute, RouteView, RouteViews } from "../dom/DomView"
export type { Views as ViewsTableOf } from "../dom/DomView"
export * as defaults from "../dom/defaults"
export * as DevDefects from "./DevDefects"
