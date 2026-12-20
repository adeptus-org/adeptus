// @vitest-environment happy-dom
import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, InvalidDeclaration, InvalidRoutes, InvalidTree } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { App, Page, start } from "../../src/web"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const shell = DocumentShell.layer(
  '<html><head><title>Site</title></head><body><div id="view"><!--router-view--></div><!--router-tail--></body></html>',
)
const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
const outlet = (_: unknown, ui: Page.TemplateUI) => ui.outlet()

it("renders and hydrates both outlets and retains their DOM across sibling navigation", async () => {
  class Team extends Context.Service<Team, string>()("layout/Team") {}
  const params = { team: Schema.String }
  const edit = Page.define({
    path: "/teams/:team/edit",
    params,
    load: { success: Schema.String, run: () => Effect.map(Team, (name) => "Edit " + name) },
    ssr: true,
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  const team = Page.define({
    path: "/teams/:team",
    params,
    view: (page, ui) => ui.el("a", { href: page.href(edit, page.params) }, "Edit"),
  })
  const teams = App.layout({
    path: "/teams/:team",
    params,
    provides: ({ params }) => Layer.succeed(Team, params.team),
    load: { success: Schema.String, run: () => Effect.map(Team, (name) => "Team " + name) },
    ssr: true,
    head: (page) => (page._tag === "Ready" ? { title: page.data } : {}),
    view: (page, { el, outlet }) => el("section", {}, el("header", {}, page.data), outlet()),
    pages: [team, edit],
  })
  const app = App.define({
    pages: [App.layout({ path: "/", view: (_, ui) => ui.outlet("main"), pages: [home, teams] })],
  })
  const first = app.href(team, { team: "Blue skies" })
  const second = app.href(edit, { team: "Blue skies" })
  expect(first).toBe("/teams/Blue%20skies")
  expect(second).toBe("/teams/Blue%20skies/edit")
  const url = new URL(first, "https://example.org")
  const match = await Effect.runPromise(app.tree.match(url))
  expect(match._tag).toBe("Matched")
  if (match._tag === "Matched") {
    expect(match.route).toBe(team)
    expect(match.layouts.map((layout) => layout.routeId)).toEqual(["layout:/", "layout:/teams/:team"])
  }
  const render = served(ServerRouter.handler(app, {}), shell)
  const response = await Effect.runPromise(Effect.provide(render(new Request(url)), headless))
  expect(response.status).toBe(200)
  const html = await response.text()
  expect(html).toContain("<title>Team Blue skies</title>")
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
  const main = document.querySelector("main[data-router-outlet]")
  const section = main?.querySelector("section")
  const link = section?.querySelector("[data-router-outlet] a")
  expect(section?.querySelector("header")?.textContent).toBe("Team Blue skies")
  expect(link?.getAttribute("href")).toBe(second)
  const running = await start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(url.href) })
  try {
    expect(document.querySelector("a")).toBe(link)
    await running.navigate(second)
    expect(document.querySelector("section")).toBe(section)
    expect(section?.querySelector("h1")?.textContent).toBe("Edit Blue skies")
    await running.navigate(app.href(home))
    expect(document.querySelector("main")).toBe(main)
    expect(main?.querySelector("h1")?.textContent).toBe("Home")
    expect(document.querySelector("section")).toBeNull()
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})

it.effect("preserves shared search fields exactly once in typed links under a layout", () =>
  Effect.gen(function* () {
    const search = { lang: Schema.Literals(["en", "es"]) }
    const target = Page.define({
      path: "/guide",
      search,
      view: (page, ui) => ui.el("h1", {}, page.search.lang),
    })
    const index = Page.define({
      path: "/",
      search,
      view: (page, ui) => ui.el("a", { href: page.href(target, { search: page.search }) }, "Guide"),
    })
    const shellWithLanguage = App.layout({ path: "/", search, view: outlet, pages: [index, target] })
    const app = App.define({ pages: [shellWithLanguage] })
    const render = served(ServerRouter.handler(app, {}), shell)
    const response = yield* Effect.provide(render(new Request("https://example.org/?lang=es")), headless)
    const html = new DOMParser().parseFromString(yield* Effect.promise(() => response.text()), "text/html")
    expect(html.querySelector("a")?.getAttribute("href")).toBe("/guide?lang=es")
    expect(app.href(target, { search: { lang: "es" } })).toBe("/guide?lang=es")
  }),
)

it.effect("keeps native form intents on an index page under a root layout", () =>
  Effect.gen(function* () {
    const save = FormAction.define({
      input: Schema.Struct({ title: Schema.String }),
      success: Schema.String,
      error: Schema.String,
    })
    const index = Page.define({
      path: "/",
      actions: { save },
      view: (page, ui) => ui.el("form", { method: "post" }, ui.el("button", page.intent("save"), "Save")),
    })
    const app = App.define({ pages: [App.layout({ path: "/", view: outlet, pages: [index] })] })
    const render = served(ServerRouter.handler(app, {}), shell)
    const response = yield* Effect.provide(render(new Request("https://example.org/")), headless)
    const html = new DOMParser().parseFromString(yield* Effect.promise(() => response.text()), "text/html")
    expect(html.querySelector('[data-router-outlet] button[name="intent"][value="save"]')?.textContent).toBe("Save")
  }),
)

it("rejects invalid layout boundaries and duplicate index pages at definition time", () => {
  const bad = (path: `/${string}`) => App.define({ pages: [App.layout({ path, view: outlet, pages: [home] })] })
  expect(() => bad("/work")).toThrow(InvalidDeclaration)
  expect(() => bad("/work")).toThrow(/"\/" under "\/work"/)
  const child = Page.define({ path: "/work/", view: outlet })
  const below = (path: `/${string}`) => App.define({ pages: [App.layout({ path, view: outlet, pages: [child] })] })
  expect(below("/").href(child)).toBe("/work/")
  expect(() => below("/work")).toThrow(/exact layout path/)
  expect(() => App.define({ pages: [App.layout({ path: "/", view: outlet, pages: [home, home] })] })).toThrow(
    InvalidTree,
  )
  const group = App.layout({ path: "/", view: outlet, pages: [home] })
  expect(() => App.define({ pages: [App.layout({ path: "/", view: outlet, pages: [group] })] })).toThrow(InvalidRoutes)
  // Untyped consumers might build an empty list dynamically.
  const empty = { ...group, pages: [] }
  expect(() => Reflect.apply(App.define, undefined, [{ pages: [empty] }])).toThrow(/at least one page/)
})

it("rejects incompatible parameter codecs even when both decode to strings", () => {
  const child = Page.define({
    path: "/teams/:team/edit",
    params: { team: Schema.String },
    view: (_, ui) => ui.el("h1", {}, "Edit"),
  })
  const layout = App.layout({
    path: "/teams/:team",
    params: { team: Schema.String.check(Schema.isMinLength(3)) },
    pages: [child],
    view: outlet,
  })
  expect(() => App.define({ pages: [layout] })).toThrow(/":team".*must reuse the layout's parameter schema/)
})
