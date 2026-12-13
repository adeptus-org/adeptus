import { Context, Effect, Layer, Schema } from "effect"
import { Query, Route } from "../src"
import type { ReadServicesOfTree, ServicesOfTree } from "../src"
import { App, Page, start, type RoutesOfApp } from "../src/web"
import { expectTypeOf } from "vitest"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed(params.name),
  ssr: true,
  dataSchema: Schema.String,
  head: page => ({ title: page.data }),
  view: (page, { el }) => {
    expectTypeOf(page.data).toEqualTypeOf<string>()
    return el("h1", {}, page.data)
  },
})
const home = Page.define({
  path: "/",
  view: (page, { el }) => {
    expectTypeOf(page.data).toEqualTypeOf<null>()
    return el("a", { href: page.href(trail, { name: "Calima" }) }, "Home")
  },
})
const app = App.define({ pages: [home, trail] })
app.href(home)
app.href(trail, { name: "Calima" })
// @ts-expect-error a path parameter is required
app.href(trail)
// @ts-expect-error wrong type for the decoded path parameter
app.href(trail, { name: 2 })
// @ts-expect-error the path must match the declared fields
Page.define({ path: "/bad/:param", params: { name: Schema.String }, view: homeView })
// @ts-expect-error the schema of a path parameter must encode to text
Page.define({ path: "/bad/:param", params: { param: Schema.Number }, view: homeView })
declare const conditionalParams: { readonly params?: { readonly id: typeof Schema.String } }
// @ts-expect-error an optional spread cannot guarantee the path parameter is decoded
Page.define({ path: "/bad/:id", ...conditionalParams, view: homeView })
declare const conditionalSearch: { readonly search?: { readonly name: typeof Schema.String } }
// @ts-expect-error an optional spread cannot guarantee the search field is decoded
Page.define({ path: "/bad", ...conditionalSearch, view: (page, ui) => ui.el("p", {}, page.search.name) })
// @ts-expect-error SSR needs a public contract
Page.define({ path: "/bad", load: () => Effect.succeed(1), ssr: true, view: homeView })
// @ts-expect-error the public contract must encode the loader result
Page.define({ path: "/bad", load: () => Effect.succeed(1), ssr: true, dataSchema: Schema.String, view: homeView })
function homeView(_: unknown, ui: Page.TemplateUI) {
  return ui.el("h1", {}, "Home")
}
expectTypeOf<RoutesOfApp<typeof app>["id"]>().toEqualTypeOf<"/" | "/trails/:name">()
expectTypeOf<ServicesOfTree<typeof app.tree>>().toEqualTypeOf<never>()
const running: Promise<App<RoutesOfApp<typeof app>, typeof app.tree>> = start(app, { root: "#view" })
void running

class City extends Query.Service<City>()("test/City", {
  args: { id: Schema.Number },
  success: Schema.String,
  error: Schema.String,
}) {}
class Local extends Context.Service<Local, string>()("test/Local") {}

const city = Page.define({
  path: "/city/:id",
  params: { id: Schema.NumberFromString },
  search: { lang: Schema.String },
  query: ({ params }) => Route.query(City, { id: params.id }),
  head: page => ({ title: page.data.toUpperCase() }),
  view: (page, ui) => {
    expectTypeOf(page.params.id).toEqualTypeOf<number>()
    expectTypeOf(page.search.lang).toEqualTypeOf<string>()
    expectTypeOf(page.data).toEqualTypeOf<string>()
    return ui.el("h1", {}, page.data)
  },
})
const clientOnly = Page.define({
  path: "/client",
  load: () => Effect.map(Local, x => x),
  view: (page, ui) => ui.el("div", {}, page.data),
})
const site = App.define({ pages: [city, clientOnly] })
site.href(city, { id: 12 }, { search: { lang: "en" } })
// @ts-expect-error required search field
site.href(city, { id: 12 })
// @ts-expect-error this route is not part of this app
site.href(home)
expectTypeOf<ServicesOfTree<typeof site.tree>>().toEqualTypeOf<City | Local>()
expectTypeOf<ReadServicesOfTree<typeof site.tree>>().toEqualTypeOf<City>()

class Theme extends Context.Service<Theme, string>()("test/Theme") {}
const focus = Page.ref<HTMLButtonElement>()(() => Effect.asVoid(Local))
const button = Page.component({ uses: { theme: Theme } }, (_: {}, { theme }, ui) =>
  ui.el("button", { ref: focus() }, theme),
)
const themed = Page.define({ path: "/theme", view: (_, ui) => button(ui, {}) })
const themeApp = App.define({ pages: [themed] })
expectTypeOf<ServicesOfTree<typeof themeApp.tree>>().toEqualTypeOf<Theme | Local>()
expectTypeOf<ReadServicesOfTree<typeof themeApp.tree>>().toEqualTypeOf<Theme>()
const themeLayer = Layer.succeed(Theme, "dark")
const owned = Page.define({
  path: "/owned",
  provides: themeLayer,
  view: (_, ui) => button(ui, {}),
})
const ownedApp = App.define({ pages: [owned] })
expectTypeOf<ServicesOfTree<typeof ownedApp.tree>>().toEqualTypeOf<Local>()
expectTypeOf<ReadServicesOfTree<typeof ownedApp.tree>>().toEqualTypeOf<never>()
