import { Array as Arr, Effect, Option, Record as Rec, Result, Tuple } from "effect"
import { RouteNotMounted } from "../errors"
import { encoder } from "./Encoder"
import type { HrefError } from "./Href"
import { nodeOf, rootsOf } from "./Mount"
import type { MountedTree } from "./Mount"
import { repeatedFields } from "./Search"
import { selectRoute } from "./Selection"
import type { AnyRoute } from "./Shapes"

// A link to a route of a tree: its node's address, once the tree is found to mount it.

/** The descriptor identity is checked before its own address encoder runs. */
export const linkIn = (
  tree: MountedTree,
  route: AnyRoute,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Effect.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.link(...args),
  })

export const hrefResultIn = (
  tree: MountedTree,
  route: AnyRoute,
  ...args: ReadonlyArray<unknown>
): Result.Result<string, HrefError> =>
  Option.match(nodeOf(tree, route), {
    onNone: () => Result.fail(new RouteNotMounted({ routeId: route.id })),
    onSome: (node) => node.hrefResult(...args),
  })

export const hrefIn = (tree: MountedTree, route: AnyRoute, ...args: ReadonlyArray<unknown>): string =>
  Result.getOrThrow(hrefResultIn(tree, route, ...args))

/** Only the current level's search changes. Keep the already encoded path
 * and the value of each field owned exclusively by other active levels: the first,
 * or every one of a list. */
export const selfLinks = (tree: Option.Option<MountedTree>, route: AnyRoute, url: URL) => {
  const own = route.search?.fields ?? {}
  const branch = Option.flatMap(tree, (mounted) => selectRoute(rootsOf(mounted), url.pathname))
  const others = Option.toArray(branch)
    .flatMap(({ layouts, page }) => [...layouts, page])
    .flatMap(({ route }) => Option.toArray(Option.fromUndefinedOr(route.descriptor.search)))
  const repeated = repeatedFields(others)
  const names = others.flatMap((schema) => Rec.keys(schema.fields)).filter((name) => !Rec.has(own, name))
  const inherited = Arr.dedupe(names).flatMap((name) =>
    url.searchParams
      .getAll(name)
      .slice(0, repeated.has(name) ? undefined : 1)
      .map((value) => Tuple.make(name, value)),
  )
  const search = Option.toArray(Option.fromUndefinedOr(route.search))
  const address = encoder(url.pathname, Option.none(), search, new URLSearchParams(inherited))
  return (options?: unknown) => Result.getOrThrow(address.hrefResult(options))
}
