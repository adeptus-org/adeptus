import { Effect, Match, Schema } from "effect"
import { App, Page, RouterStatus } from "@adeptus/core/web"

const trails = ["Calima", "Dapa", "Pance", "Farallones"]

// After a navigation the router focuses the element marked data-router-focus, so
// keyboard and screen reader users land on the new page instead of the body.
const focusHere = { tabindex: "-1", "data-router-focus": "" }

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
  ssr: true,
  head: (page) => (page._tag === "Ready" ? { title: page.data } : {}),
  view: (page, { el }) => el("article", {}, el("h1", focusHere, page.data), el("a", { href: "/" }, "All trails")),
})

const home = Page.define({
  path: "/",
  head: () => ({ title: "Trail notes" }),
  view: (page, { el }) =>
    el(
      "section",
      {},
      el("h1", focusHere, "Trail notes"),
      el("ul", {}, ...trails.map((name) => el("li", {}, el("a", { href: page.href(trail, { name }) }, name)))),
    ),
})

// The line at the top while a page loads, also after Back or a navigation from code,
// which mark no link. Its look is `.progress` in style.css.
const Progress = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ navigation: status.navigation }) },
  (_, __, ui, { navigation }) =>
    ui.el("div", {
      class: "progress",
      "aria-hidden": "true",
      ...Match.valueTags(navigation, { Idle: () => ({ hidden: true }), Pending: () => ({}) }),
    }),
)

// What says that a navigation from code failed: the page on screen stays, and no link says so.
const Failure = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ failure: status.failure }) },
  (_, __, ui, { failure }) =>
    ui.el("p", { class: "failure", hidden: failure._tag === "Idle" }, "That page could not be opened. Try again."),
)

const shell = App.layout({
  path: "/",
  pages: [home, trail],
  view: (_, ui) => ui.el("div", {}, Progress(ui, {}), Failure(ui, {}), ui.outlet()),
})

export const app = App.define({ pages: [shell] })
