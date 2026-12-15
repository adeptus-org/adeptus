/**
 * Replacing a running app's pages with those of its code loaded again, in development:
 * what tells two loads of an app's routes apart (`contractOf`), and the service a
 * mounted app is asked to draw with another load's pages (`HotPages`).
 */
import { Context, Predicate } from "effect"
import type { Effect } from "effect"
import { rootsOf } from "../core/route/Route"
import type { MountedRoute } from "../core/route/Route"
import type { MountedTree } from "../core/route/Mount"

/** How deep the parts of a route are read: a route's own options, their schemas and
 * what those hold, never the whole graph they reach. */
const DEPTH = 8

/** What a value says, as text: a function by its source, an object by its own fields
 * in order, so that two loads of the same code say the same, and an edit says another. */
const said = (value: unknown, depth: number, seen: Set<object>): string => {
  if (Predicate.isFunction(value)) return "fn:" + value.toString()
  if (!Predicate.isObject(value)) return typeof value + ":" + String(value)
  if (seen.has(value)) return "seen"
  if (depth === 0) return "deep"
  seen.add(value)
  const fields = Array.isArray(value)
    ? value.map((item) => said(item, depth - 1, seen))
    : Object.keys(value)
        .sort()
        .map((name) => name + "=" + said(Reflect.get(value, name), depth - 1, seen))
  seen.delete(value)
  return "{" + fields.join(",") + "}"
}

/** A mounted route by what it does (where its data comes from, its guard, its
 * actions, its descriptor's options), its children after it. */
const routeContract = ({ children, ...route }: MountedRoute): string =>
  said(route, DEPTH, new Set()) + "[" + children.map(routeContract).join(";") + "]"

/**
 * What an app's routes promise besides their views: each route's id, path and place in
 * the tree, and what it says of its data, guards and actions (its options, functions by
 * their source). The views of a page are not in it: two loads of an app that differ in
 * them alone have the same contract, and the running router serves the second. What a
 * function reads from outside itself (a constant of its module) is not compared.
 */
export const contractOf = (tree: MountedTree): string => rootsOf(tree).map(routeContract).join("\n")

/** What a mounted app answers when asked to draw another load's pages. */
export type Replaced =
  /** The screen on display is drawn with them, the router and its store as they were. */
  | "redrawn"
  /** Their routes are not the ones running: only loading the document again shows them. */
  | "reload"
  /** Another load's pages, asked for after them, are drawn instead: these never are. */
  | "superseded"

/** The pages a mounted app draws with: replaced by another load of the same app's
 * (`App.define` run again once its code changed), in development. */
export class HotPages
  extends /*#__PURE__*/ Context.Service<
    HotPages,
    {
      /** Draws the screen on display with `next`'s pages, when its routes keep the same
       * contract (`contractOf`); says `reload` otherwise, or when they cannot be drawn. */
      readonly replace: (next: unknown) => Effect.Effect<Replaced>
    }
  >()("adeptus/web/HotPages") {}
