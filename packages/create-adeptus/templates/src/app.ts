import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trails = ["Calima", "Dapa", "Pance", "Farallones"]

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed("Notes for " + params.name),
  ssr: true,
  dataSchema: Schema.String,
  head: page => ({ title: page.data }),
  view: (page, { el }) =>
    el("article", {},
      // The router moves focus to this heading after each navigation.
      el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
      el("a", { href: "/" }, "All trails")),
})

const home = Page.define({
  path: "/",
  head: () => ({ title: "Trail notes" }),
  view: (page, { el }) =>
    el("section", {},
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Trail notes"),
      el("ul", {}, ...trails.map(name =>
        el("li", {}, el("a", { href: page.href(trail, { name }) }, name)),
      )),
    ),
})

export const app = App.define({ pages: [home, trail] })
