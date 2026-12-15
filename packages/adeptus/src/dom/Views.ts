/**
 * Views drawn in a document: what a view is (`View`, `DomView`, `DescribedView`), the
 * props each state's view is given, and the table of a tree's views the outlet draws
 * from (`make`). `screen/view/Views`, typed by the DOM host.
 *
 * @since 0.1.0
 * @category Views
 */

import type { AnyRoute, RouteTree } from "../core/route/Route"
import { make as makeViews } from "../screen/view/ViewRegistry"
import type { Views, ViewsTable, ViewTools } from "./DomView"

export { described, dom } from "../renderer/view/ViewFunctions"
export { PageInfo, RendererFamily, SubmitStatus, viewFamily, viewOf, withLifetime } from "../renderer/view/View"
export { lazy } from "../screen/view/View"
export type {
  DescribedView,
  DomView,
  Draw,
  FollowOptions,
  LinkStateOptions,
  ServerProps,
  View,
} from "../renderer/view/View"
export type { Lazy, Slot, ViewInput } from "../screen/view/View"
export type {
  AnyFrameProps,
  AnyReadyProps,
  AnyRouteView,
  AnyRouteViews,
  DrawnRoute,
  ErrorViewProps,
  FrameProps,
  ReadyProps,
  RouteView,
  RouteViews,
  ViewProps,
  Views,
  ViewsTable,
  ViewTools,
} from "./DomView"

/** A table of views for a tree, checked against it: one entry per route, by its id.
 *
 * @since 0.1.0
 * @category Views
 */
export const make = <R extends AnyRoute>(
  tree: RouteTree<R, unknown, unknown>,
  table: NoInfer<ViewsTable<R>>,
): Views<R> => makeViews<R, ViewTools>(tree, table)
