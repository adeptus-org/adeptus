import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed("Notes for " + params.name),
  ssr: true,
  dataSchema: Schema.String,
  head: page => ({ title: page.data + " · Trail notes" }),
  view: (page, { el }) =>
    el("section", {},
      el("h1", {}, page.data),
      el("a", { href: "/" }, "All trails"),
    ),
})

const home = Page.define({
  path: "/",
  head: () => ({ title: "Trail notes" }),
  view: (page, { el }) =>
    el("section", {},
      el("h1", {}, "Trail notes"),
      el("a", { href: page.href(trail, { name: "Calima" }) }, "Calima"),
    ),
})

export const app = App.define({ pages: [home, trail] })
