import { Effect, Option, Result } from "effect"
import { RouteNotMounted } from "../errors"
import { encoder } from "./Encoder"
import type { HrefError } from "./Href"
import { nodeOf, rootsOf } from "./Mount"
import type { MountedTree } from "./Mount"
import { selectRoute } from "./Selection"
import type { AnyRoute } from "./Shapes"

// A link to a route of a tree: its node's address, once the tree is found to mount it.

/** The descriptor identity is checked before its own address encoder runs. */
export const linkIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): Effect.Effect<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Effect.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.link(...args),
  })

export const hrefResultIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): Result.Result<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Result.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.hrefResult(...args),
  })

export const hrefIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): string =>
  Result.getOrThrow(hrefResultIn(tree, route, ...args))

/** Only the current level's search changes. Keep the already encoded path
 * and the first value of each field owned exclusively by other active levels. */
export const selfLinks = (tree: Option.Option<MountedTree>, route: AnyRoute, url: URL) => {
  const inherited = new URLSearchParams()
  const branch = Option.flatMap(tree, mounted => selectRoute(rootsOf(mounted), url.pathname))
  for (const { layouts, page } of Option.toArray(branch)) {
    for (const level of [...layouts, page]) {
      for (const name of Object.keys(level.route.search?.fields ?? {})) {
        if (route.search && Object.hasOwn(route.search.fields, name)) continue
        const value = url.searchParams.get(name)
        if (value !== null) inherited.set(name, value)
      }
    }
  }
  const address = encoder(url.pathname, Option.none(), route.search ? [route.search] : [], inherited)
  return (options?: unknown) => Result.getOrThrow(address.hrefResult(options))
}
