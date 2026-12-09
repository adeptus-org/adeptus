import { Array as Arr } from "effect"
import type { MountedRoute } from "./Shapes"

// Walks over the mounted routes of a tree: all of them, and what they share.

/** The intents declared more than once on one branch (by a route and by one under
 * it), each with the ids of the routes that declare it, outermost first. */
export function sharedIntents(
  routes: ReadonlyArray<MountedRoute>,
  above: ReadonlyArray<MountedRoute> = [],
): ReadonlyArray<{ readonly intent: string; readonly routeIds: ReadonlyArray<string> }> {
  return routes.flatMap((route) => {
    const own = Object.keys(route.actionsOf).flatMap((intent) =>
      Arr.match(above.filter((layout) => Object.hasOwn(layout.actionsOf, intent)), {
        onEmpty: () => [],
        onNonEmpty: (declaring) => [{ intent, routeIds: [...declaring, route].map((one) => one.id) }],
      }))
    return [...own, ...sharedIntents(route.children, [...above, route])]
  })
}

/** Every route of the tree, layouts and children included. */
export function flatten(routes: ReadonlyArray<MountedRoute>): ReadonlyArray<MountedRoute> {
  return routes.flatMap((route) => [route, ...flatten(route.children)])
}

/** A public screen and a view table discriminate their routes by these ids. */
export const sharedRouteIds = (nodes: ReadonlyArray<MountedRoute>): ReadonlyArray<string> =>
  Object.values(Arr.groupBy(nodes, (node) => node.id)).filter((same) => same.length > 1).map((same) => same[0].id)
