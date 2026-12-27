import { Option } from "effect"
import { InvalidDeclaration } from "../errors"
import type { AnyRoute, IdOf, MountedRoute as MountedNode } from "./Shapes"
import type { SearchSchema } from "./Schemas"

export type MountRole = "Page" | "Layout"
/** All placement-dependent inputs belong to the tree, including the resolved ID. */
export type MountPoint = Pick<MountedNode, "id" | "path" | "role" | "children"> & {
  readonly search: ReadonlyArray<SearchSchema>
}
type Mount = (point: MountPoint) => MountedNode

/** The mount always executes the closure created with this descriptor's loaders and schemas. */
export class RouteDescriptor {
  readonly #mount: Mount

  constructor(mount: Mount) {
    this.#mount = mount
  }

  static mountAt(route: RouteDescriptor, point: MountPoint): MountedNode {
    if (!(#mount in route))
      throw new InvalidDeclaration({
        api: "Route.tree",
        reason: "not-a-route",
        subject: String(Reflect.get(Object(route), "id")),
      })
    Object.freeze(point.children)
    return Object.freeze(route.#mount(point))
  }
}

interface Placement<R extends AnyRoute> extends Pick<
  MountedNode,
  "path" | "role" | "dataSchema" | "staleMillis" | "freshness" | "commitWhen" | "persists"
> {
  readonly descriptor: R
  readonly id: IdOf<R>
  readonly params: R["params"]
  readonly search: R["search"]
  readonly children: ReadonlyArray<MountedRoute>
}

/** Placement and settings in this tree, discriminated by the mounted id.
 *
 * @since 0.1.0
 * @category Routing
 */
export type MountedRoute<R extends AnyRoute = AnyRoute> = R extends AnyRoute ? Placement<R> : never

type Entry = { readonly node: MountedNode; readonly mount: MountedRoute }

/** The tree owns both the public placements and the executable nodes for those descriptors. */
export class MountedTree {
  readonly #roots: ReadonlyArray<MountedNode>
  readonly #byRoute = new Map<AnyRoute, Entry>()
  /** The latest other load of this app, whose routes stand for this tree's own. */
  #latest: Option.Option<{ readonly tree: MountedTree; readonly byRoute: ReadonlyMap<AnyRoute, Entry> }> = Option.none()
  readonly mounted: ReadonlyArray<MountedRoute>

  constructor(roots: ReadonlyArray<MountedNode>) {
    this.#roots = roots
    const describe = (node: MountedNode): MountedRoute => {
      const { descriptor, path, role, dataSchema, staleMillis, freshness, commitWhen, persists } = node
      const mount = Object.freeze({
        descriptor,
        id: node.id,
        params: descriptor.params,
        search: descriptor.search,
        path,
        role,
        dataSchema,
        staleMillis,
        freshness,
        commitWhen,
        persists,
        children: Object.freeze(node.children.map(describe)),
      })
      this.#byRoute.set(descriptor, { node, mount })
      return mount
    }
    this.mounted = Object.freeze(roots.map(describe))
  }

  readonly #entryOf = (route: AnyRoute): Option.Option<Entry> =>
    Option.orElse(Option.fromUndefinedOr(this.#byRoute.get(route)), () =>
      Option.flatMap(this.#latest, ({ byRoute }) => Option.fromUndefinedOr(byRoute.get(route))),
    )

  /** A lookup succeeds only for the very descriptor stored in this mount. */
  readonly mountedOf = <R extends AnyRoute>(route: R): Option.Option<MountedRoute<R>> => {
    return Option.filter(
      Option.map(this.#entryOf(route), ({ mount }) => mount),
      (mount): mount is MountedRoute<R> => mount.descriptor === route,
    )
  }

  /** Lets the routes of another load of the same app stand for this tree's own, found by
   * their ids: its views link to its routes, and this tree goes on running. They take the
   * place of those of the load before. The caller has checked that both declare the same. */
  static standIn(this: void, tree: MountedTree, next: MountedTree): void {
    const byId = new Map(Array.from(tree.#byRoute.values(), (entry) => [entry.node.id, entry]))
    const byRoute = new Map<AnyRoute, Entry>()
    for (const [descriptor, { node }] of next.#byRoute) {
      const own = byId.get(node.id)
      if (own) byRoute.set(descriptor, { node: own.node, mount: Object.freeze({ ...own.mount, descriptor }) })
    }
    tree.#latest = Option.some({ tree: next, byRoute })
  }

  /** The tree of the views on screen: that of the latest load, or this one. */
  static drawnBy(this: void, tree: MountedTree): MountedTree {
    return Option.match(tree.#latest, { onNone: () => tree, onSome: (latest) => latest.tree })
  }

  static rootsOf(this: void, tree: MountedTree): ReadonlyArray<MountedNode> {
    if (!(#roots in tree))
      throw new InvalidDeclaration({ api: "Route.tree", reason: "not-a-tree", subject: "the tree" })
    return tree.#roots
  }

  static nodeOf(this: void, tree: MountedTree, route: AnyRoute): Option.Option<MountedNode> {
    return Option.map(tree.#entryOf(route), ({ node }) => node)
  }
}

export const { rootsOf, nodeOf, standIn, drawnBy } = MountedTree
