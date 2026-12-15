import { Context, Effect, Layer, Schema } from "effect"
import { Route, Router } from "../../src"
import type { GivenAt, RoutesOfTree, ServicesOfTree } from "../../src"
import { Page, WebRouter } from "../../src/web"
import type { PagesOf } from "../../src/web"

class Team extends Context.Service<Team, string>()("types/implicit/Team") {}

const params = Schema.Struct({ team: Schema.String })
const layout = Route.define({
  params,
  search: Schema.Struct({ lang: Schema.String }),
  provides: ({ params }) => Layer.succeed(Team, params.team),
})
const member = Route.define({
  params: Schema.Struct({ team: Schema.String, member: Schema.NumberFromString }),
  load: ({ params }) => Effect.map(Team, (team) => team + params.member),
})
const home = Route.define({})
const routes = Route.tree([
  { path: "/", route: home },
  { path: "/teams/:team", layout, children: [{ path: ":member", route: member }] },
])
class Teams extends Router.Service<Teams>()("types/implicit/Teams", routes) {}

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Placed = RoutesOfTree<typeof routes>
export const keys: Same<keyof PagesOf<Placed>, "/" | "layout:/teams/:team" | "/teams/:team/:member"> = true
export const given: Same<GivenAt<Placed, "/teams/:team/:member">, Team> = true
export const outside: Same<GivenAt<Placed, "/">, never> = true
export const needs: Same<ServicesOfTree<typeof routes>, never> = true

const pages = {
  "/": { views: { ready: Page.template(home, (_, ui) => ui.el("p", {}, "Home")) } },
  "layout:/teams/:team": {
    views: { ready: Page.template(layout, (_, ui) => ui.el("main", { "data-router-outlet": "" })) },
  },
  "/teams/:team/:member": { views: { ready: Page.template(member, (page, ui) => ui.el("p", {}, page.data)) } },
}
WebRouter.define({ router: Teams, pages })
// @ts-expect-error the view table must cover every derived ID
WebRouter.define({ router: Teams, pages: { "/": pages["/"] } })
// @ts-expect-error a label that is not in the tree is not a valid page
WebRouter.define({ router: Teams, pages: { ...pages, missing: pages["/"] } })
routes.href(member, { team: "red", member: 4 }, { search: { lang: "es" } })
// @ts-expect-error the layout's search fields are still required
routes.href(member, { team: "red", member: 4 })
// @ts-expect-error dynamic params are checked with the descriptor's schema
routes.href(member, { team: "red", member: "4" }, { search: { lang: "es" } })
// @ts-expect-error a descriptor without a path cannot derive an address-based cache key
member.cacheKey({ params: { team: "red", member: 4 }, url: new URL("https://example.org/teams/red/4") })
