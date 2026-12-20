import { Context, Effect, Layer, Schema } from "effect"
import { expectTypeOf } from "vitest"
import type { GivenAt, ReadServicesOfTree, RoutesOfTree, ServicesOfTree } from "../../src"
import { App, Page, type RoutesOfApp } from "../../src/web"

class Workspace extends Context.Service<Workspace, string>()("app-layout/Workspace") {}
class Theme extends Context.Service<Theme, string>()("app-layout/Theme") {}
class Analytics extends Context.Service<Analytics, string>()("app-layout/Analytics") {}
const track = Page.ref<HTMLHeadingElement>()(() => Effect.asVoid(Analytics))
const title = Page.component({ uses: { theme: Theme } }, ({ text }: { text: string }, { theme }, ui) =>
  ui.el("h1", { ref: track(), class: theme }, text),
)
const params = { team: Schema.String }
const home = Page.define({ path: "/", view: (_, ui) => ui.el("p", {}, "Home") })
const index = Page.define({ path: "/teams/:team", params, view: (page, ui) => ui.el("p", {}, page.params.team) })
const member = Page.define({
  path: "/teams/:team/:member",
  params: { ...params, member: Schema.NumberFromString },
  search: { tab: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.map(Workspace, (name) => name + params.member) },
  ssr: true,
  view: (page, ui) => title(ui, { text: page.data }),
})
const team = App.layout({
  path: "/teams/:team",
  params,
  search: { lang: Schema.String },
  provides: ({ params }) => Layer.succeed(Workspace, params.team),
  load: { success: Schema.String, run: ({ params }) => Effect.succeed(params.team) },
  ssr: true,
  head: (page) => ({ title: page._tag === "Ready" ? page.data : page.error.message }),
  view: (page, ui) => {
    expectTypeOf(page.params.team).toEqualTypeOf<string>()
    expectTypeOf(page.search.lang).toEqualTypeOf<string>()
    expectTypeOf(page.data).toEqualTypeOf<string>()
    return ui.el("section", {}, title(ui, { text: page.data }), ui.outlet())
  },
  pages: [index, member],
})
const app = App.define({
  pages: [
    App.layout({
      path: "/",
      provides: Layer.succeed(Theme, "dark"),
      view: (_, ui) => ui.outlet("main"),
      pages: [home, team],
    }),
  ],
})
app.href(home)
// @ts-expect-error A route with no params or search takes only the page.
app.href(home, {})
// @ts-expect-error A four-argument mount must declare a capture type.
Page.ref<HTMLElement>()((_element, _capture, _tools, _signal) => Effect.void)
app.href(index, { team: "red" }, { search: { lang: "en" } })
app.href(member, { team: "red", member: 2 }, { search: { tab: "recent", lang: "en" } })
// @ts-expect-error a layout's required search fields travel with the link
app.href(member, { team: "red", member: 2 }, { search: { tab: "recent" } })
// @ts-expect-error the child still requires a decoded numeric member ID
app.href(member, { team: "red", member: "2" }, { search: { tab: "recent", lang: "en" } })
type Routes = RoutesOfTree<typeof app.tree>
expectTypeOf<RoutesOfApp<typeof app>["id"]>().toEqualTypeOf<
  "/" | "layout:/" | "/teams/:team" | "layout:/teams/:team" | "/teams/:team/:member"
>()
expectTypeOf<GivenAt<Routes, "/teams/:team/:member">>().toEqualTypeOf<Theme | Workspace>()
expectTypeOf<GivenAt<Routes, "/">>().toEqualTypeOf<Theme>()
expectTypeOf<ServicesOfTree<typeof app.tree>>().toEqualTypeOf<Analytics>()
expectTypeOf<ReadServicesOfTree<typeof app.tree>>().toEqualTypeOf<never>()
const standalone = App.define({ pages: [team] })
expectTypeOf<ServicesOfTree<typeof standalone.tree>>().toEqualTypeOf<Theme | Analytics>()
expectTypeOf<ReadServicesOfTree<typeof standalone.tree>>().toEqualTypeOf<Theme>()

const themed = Page.define({
  path: "/themed",
  provides: Layer.succeed(Theme, "dark"),
  load: { success: Schema.String, run: () => Effect.map(Theme, (value) => value.toUpperCase()) },
  ssr: true,
  view: (page, ui) => title(ui, { text: page.data }),
})
const plain = App.define({ pages: [themed] })
expectTypeOf<ServicesOfTree<typeof plain.tree>>().toEqualTypeOf<Analytics>()
expectTypeOf<ReadServicesOfTree<typeof plain.tree>>().toEqualTypeOf<never>()

const outlet = (_: unknown, ui: Page.TemplateUI) => ui.outlet()
declare const ui: Page.TemplateUI
// @ts-expect-error an input cannot contain a child page
ui.outlet("input")
// @ts-expect-error an image cannot contain a child page
ui.outlet("img")
declare const conditionalLayer: { readonly provides?: Layer.Layer<Theme> }
// @ts-expect-error an optional spread cannot guarantee a service to descendants
App.layout({ path: "/", ...conditionalLayer, pages: [team], view: outlet })
// @ts-expect-error layouts must contain a page or another layout
App.layout({ path: "/", pages: [], view: outlet })
// @ts-expect-error the parent must declare its own path parameters
App.layout({ path: "/teams/:team", pages: [index], view: outlet })
// @ts-expect-error the child and parent must agree about the decoded :team
App.layout({ path: "/teams/:team", params: { team: Schema.NumberFromString }, pages: [member], view: outlet })
// @ts-expect-error an adjacent segment is not a descendant
App.layout({ path: "/team", pages: [index], view: outlet })
// @ts-expect-error the prefix also applies to nested layouts
App.layout({ path: "/other", pages: [team], view: outlet })
const withSlash = Page.define({ path: "/work/", view: outlet })
// @ts-expect-error an empty child segment cannot silently change the URL of an index
App.layout({ path: "/work", pages: [withSlash], view: outlet })
// @ts-expect-error a regular page cannot silently discard children
Page.define({ path: "/", pages: [home], view: outlet })
