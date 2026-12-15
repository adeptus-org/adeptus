// A host with no DOM: its views return plain objects, and its "outlet" is a function
// that draws the router's screen as a tree of them. What a native host would be, as
// small as a test needs: it reads the router and the views table the same way the
// DOM's outlet does (the screen's state, `lookupFor`, each route's slots).
import { Context, Effect, Option } from "effect"
import { hrefIn } from "../../src/core/route/Route"
import type { AnyRoute, RouteTree } from "../../src/core/route/Route"
import { dataKeyOfMatch } from "../../src/core/cache/CacheKey"
import type { ViewKey } from "../../src/core/router/reads/Addresses"
import type { RouterState } from "../../src/core/router/screen/State"
import { pageInfoOf } from "../../src/renderer/view/View"
import type { Host, View, ViewTools } from "../../src/renderer/view/View"
import type { DrawnRoute, ViewsTable } from "../../src/screen/view/View"
import { lookupFor, make } from "../../src/screen/view/ViewRegistry"
import type { Views } from "../../src/screen/view/ViewRegistry"

/** What this host draws: a tag, maybe some text, and what is inside. */
export interface ObjectNode {
  readonly tag: string
  readonly text?: string
  readonly children: ReadonlyArray<ObjectNode>
}

export interface ObjectHost extends Host {
  readonly node: ObjectNode
  readonly element: ObjectNode
}

/** Every host's tools, and this host's own: where a layout puts what is under it. */
export interface ObjectTools extends ViewTools<ObjectHost> {
  readonly child: ObjectNode
}

export const node = (tag: string, ...children: ReadonlyArray<ObjectNode | string>): ObjectNode => ({
  tag,
  children: children.map((child) => (typeof child === "string" ? { tag: "text", text: child, children: [] } : child)),
})

const nothing = node("nothing")

/** Draws a view of this host: one of its own code. A view described for a renderer's
 * family has no renderer here. */
const drawn = <P extends ObjectTools>(view: View<P>, props: P): ObjectNode =>
  view._tag === "DomView" ? view.draw(props) : node("undrawn", view.family)

/** The screen the router shows, drawn by this host: each layout around its page. */
export const objectOutlet = <R extends AnyRoute>(
  router: { readonly tree: RouteTree<R>; readonly snapshot: () => RouterState<R>; readonly [dataKeyOfMatch]: ViewKey },
  views: Views<R, ObjectTools>,
) =>
  Effect.map(lookupFor(router.tree, views), (lookup) => {
    const dataKey = router[dataKeyOfMatch]
    const tools = (href: string, child: ObjectNode): ObjectTools => ({
      url: new URL(href, "https://host.test/"),
      signal: new AbortController().signal,
      services: Context.empty(),
      child,
      href: hrefIn.bind(undefined, router.tree),
      linkState: () => undefined,
      navigate: () => undefined,
      back: () => undefined,
      forward: () => undefined,
      urlAt: () => Option.none(),
      actionState: () => undefined,
      onPage: () => undefined,
      beforePage: () => undefined,
      retryResource: () => undefined,
      run: () => undefined,
      follow: () => undefined,
      store: { update: () => undefined, invalidate: () => undefined },
    })
    const ready = (routeId: string): Option.Option<DrawnRoute<ObjectTools>["ready"]> =>
      Option.map(lookup(routeId), (route) => route.ready)
    return (): ObjectNode => {
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") return node(screen._tag.toLowerCase())
      const page = Option.match(
        Option.flatMap(ready(screen.routeId), (slot) => slot.now()),
        {
          onNone: () => nothing,
          onSome: (view) =>
            drawn(view, {
              ...tools(screen.href, nothing),
              routeId: screen.routeId,
              dataKey: dataKey(screen),
              params: screen.params,
              search: screen.search,
              data: screen.data,
              resources: screen.resources,
              services: Context.empty(),
              under: pageInfoOf(screen),
              onUpdate: () => undefined,
            }),
        },
      )
      // Inside out: the innermost layout holds the page, each holds the one under it.
      return screen.layouts.toReversed().reduce(
        (inside, layout) =>
          Option.match(
            Option.flatMap(ready(layout.routeId), (slot) => slot.now()),
            {
              onNone: () => inside,
              onSome: (view) =>
                drawn(view, {
                  ...tools(screen.href, inside),
                  routeId: layout.routeId,
                  dataKey: dataKey(layout),
                  params: layout.params,
                  search: layout.search,
                  data: layout.data,
                  resources: layout.resources,
                  services: Context.empty(),
                  under: pageInfoOf(screen),
                  onUpdate: () => undefined,
                }),
            },
          ),
        page,
      )
    }
  })

/** A views table of this host for a tree, checked against it like the web's. */
export const objectViews = <R extends AnyRoute>(
  tree: RouteTree<R, unknown, unknown>,
  table: NoInfer<ViewsTable<R, ObjectTools>>,
): Views<R, ObjectTools> => make<R, ObjectTools>(tree, table)
