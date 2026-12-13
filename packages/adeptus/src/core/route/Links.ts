import { Effect, Option, Result } from "effect"
import { RouteNotMounted } from "../errors"
import type { HrefError } from "./Href"
import { nodeOf } from "./Mount"
import type { MountedTree } from "./Mount"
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
