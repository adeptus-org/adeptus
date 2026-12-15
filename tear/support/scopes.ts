// A layout that provides a service of its own (`provides`), one instance per scope
// of its params, counted as it is built and released; its pages read it, and a
// load that redirects into it.
import { Context, Effect, Layer, Schema } from "effect"
import { Route } from "../../packages/adeptus/src"
import type { AnyTree, holder } from "./app"

export class Drawer extends Context.Service<Drawer, { readonly id: number; readonly shop: string }>()("tear/Drawer") {}

export interface Drawers {
  readonly built: Array<{ id: number; shop: string }>
  readonly released: Array<number>
}

export const drawers = (): Drawers => ({ built: [], released: [] })

export const scopesTree =
  (counted: Drawers) =>
  (held: ReturnType<typeof holder>): AnyTree => {
    let next = 0
    const drawer = (shop: string) =>
      Layer.effect(
        Drawer,
        Effect.acquireRelease(
          Effect.sync(() => {
            const one = { id: ++next, shop }
            counted.built.push(one)
            return one
          }),
          (one) => Effect.sync(() => void counted.released.push(one.id)),
        ),
      )
    const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
    const shop = Route.define({
      id: "shop",
      params: Schema.Struct({ s: Schema.String }),
      load: () => Effect.void,
      provides: ({ params }) => drawer(params.s),
    })
    const pageOf = (id: string) =>
      Route.define({
        id,
        params: Schema.Struct({ s: Schema.String }),
        load: () => Effect.flatMap(Drawer, (d) => Effect.as(held(`${id} with drawer ${d.id}`), d.id)),
      })
    const moved = Route.define({
      id: "moved",
      load: () => Effect.andThen(held("moved"), Route.redirect("/shop/x/a")),
    })
    return Route.tree([
      { path: "/", route: home },
      { path: "/moved", route: moved },
      {
        path: "/shop/:s",
        layout: shop,
        children: [
          { path: "a", route: pageOf("a") },
          { path: "b", route: pageOf("b") },
        ],
      },
    ]) as unknown as AnyTree
  }
