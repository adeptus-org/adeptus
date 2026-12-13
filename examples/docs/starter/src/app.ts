import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"

const home = Route.define({ id: "home" })
const trail = Route.define({
  id: "trail",
  params: Schema.Struct({ name: Schema.String }),
  load: ({ params }) => Effect.succeed("Notes for " + params.name),
})

const tree = Route.tree([
  { path: "/", route: home },
  { path: "/trails/:name", route: trail },
])
class Trails extends Router.Service<Trails>()("trails/Router", tree) {}

const list = Page.template(home, (page, { el }) =>
  el("section", {}, el("h1", {}, "Trail notes"), el("a", { href: page.href(trail, { name: "Calima" }) }, "Calima")),
)
const detail = Page.template(trail, (page, { el }) =>
  el("section", {}, el("h1", {}, page.data), el("a", { href: page.href(home) }, "All trails")),
)

export const app = WebRouter.define({
  router: Trails,
  pages: {
    home: { views: { ready: list } },
    trail: { views: { ready: detail } },
  },
})
