import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { FormAction, Query, Route } from "../../src"
import type { LoadError, ReadServicesOfTree, ServicesOfTree } from "../../src"
import { App, Page, start, type RoutesOfApp } from "../../src/web"
import type { Definition } from "../../src/dom/Definition"
import { expectTypeOf } from "vitest"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed(params.name) },
  ssr: true,
  head: (page) => ({ title: page._tag === "Ready" ? page.data : page.error.message }),
  view: (page, { el }) => {
    expectTypeOf(page.data).toEqualTypeOf<string>()
    return el("h1", {}, page.data)
  },
})
const home = Page.define({
  path: "/",
  view: (page, { el }) => {
    expectTypeOf(page.data).toEqualTypeOf<null>()
    page.hrefSelf()
    // @ts-expect-error this page does not declare search fields
    page.hrefSelf({ search: { lang: "es" } })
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
// @ts-expect-error a misspelt param: the error names the param the page takes
app.href(trail, { nam: "Calima" })
const orphan = Page.define({ path: "/orphan", view: homeView })
// @ts-expect-error a page the app does not mount: the error names it
app.href(orphan)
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
Page.define({
  path: "/bad",
  // @ts-expect-error the public contract must encode the loader result
  load: { success: Schema.String, run: () => Effect.succeed(1) },
  ssr: true,
  view: homeView,
})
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
class Activity extends Query.Service<Activity>()("test/Activity", {
  args: { id: Schema.Number },
  success: Schema.Array(Schema.String),
  error: Schema.String,
}) {}

// Screens and head may appear before resources. The ready view and
// the app's request layer must still infer the named query and its services.
const city = Page.define({
  path: "/city/:id",
  params: { id: Schema.NumberFromString },
  search: { lang: Schema.String },
  query: ({ params }) => Route.query(City, { id: params.id }),
  screens: {
    loading: (props, ui) => {
      expectTypeOf(props.params.id).toEqualTypeOf<number>()
      expectTypeOf(props.search.lang).toEqualTypeOf<string>()
      return ui.el("p", {}, "Opening " + props.params.id)
    },
    error: ({ error }, ui) => {
      if (error._tag === "LoadFailed") expectTypeOf(error.error).toEqualTypeOf<string>()
      return ui.el("p", {}, error.message)
    },
  },
  head: (page) => {
    expectTypeOf(page.params.id).toEqualTypeOf<number>()
    expectTypeOf(page.search.lang).toEqualTypeOf<string>()
    expectTypeOf(page.url).toEqualTypeOf<URL>()
    expectTypeOf(page.href).toEqualTypeOf<string>()
    expectTypeOf(page.under.href).toEqualTypeOf<string>()
    // @ts-expect-error a head must narrow the page before reading its data
    void page.data
    // @ts-expect-error a head must narrow the page before reading its error
    void page.error
    if (page._tag === "Failed") {
      expectTypeOf(page.error).toEqualTypeOf<LoadError<string>>()
      // @ts-expect-error a failed load has no data
      void page.data
      return { title: page.error.message }
    }
    // @ts-expect-error a ready page has no error
    void page.error
    return { title: page.data.toUpperCase() }
  },
  resources: ({ params }) => ({ activity: Route.query(Activity, params) }),
  actions: { save: FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.String }) },
  view: (page, ui) => {
    expectTypeOf(page.params.id).toEqualTypeOf<number>()
    expectTypeOf(page.search.lang).toEqualTypeOf<string>()
    expectTypeOf(page.data).toEqualTypeOf<string>()
    expectTypeOf<keyof typeof page.resources>().toEqualTypeOf<"activity">()
    const activity = ui.read(page.resources.activity)
    if (activity._tag === "Ready") expectTypeOf(activity.value).toEqualTypeOf<ReadonlyArray<string>>()
    page.intent("save")
    // @ts-expect-error screens must not widen the page's intents
    page.intent("unknown")
    // @ts-expect-error hrefSelf requires every non-optional search field
    page.hrefSelf()
    // @ts-expect-error the path parameters are already bound
    page.hrefSelf(page.params, { search: page.search })
    return ui.el("a", { href: page.hrefSelf({ search: { lang: "es" } }) }, page.data)
  },
})
const clientOnly = Page.define({
  path: "/client",
  load: () => Effect.map(Local, (x) => x),
  view: (page, ui) => ui.el("div", {}, page.data),
})
const site = App.define({ pages: [city, clientOnly] })
site.href(city, { id: 12 }, { search: { lang: "en" } })
// @ts-expect-error required search field
site.href(city, { id: 12 })
// @ts-expect-error this route is not part of this app
site.href(home)
expectTypeOf<ServicesOfTree<typeof site.tree>>().toEqualTypeOf<City | Activity | Local>()
expectTypeOf<ReadServicesOfTree<typeof site.tree>>().toEqualTypeOf<City | Activity>()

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

class LoadingLabel extends Context.Service<LoadingLabel, string>()("test/LoadingLabel") {}
const label = Page.component({ uses: { label: LoadingLabel } }, (_: {}, { label }, ui) => ui.el("p", {}, label))
const filtered = Page.define({
  path: "/list",
  search: { status: Schema.optional(Schema.Literals(["open", "closed"])) },
  provides: themeLayer,
  screens: {
    loading: (_, ui) => label(ui, {}),
    error: (_, ui) => button(ui, {}),
  },
  view: (page, ui) => {
    // @ts-expect-error an invalid filter cannot be linked
    page.hrefSelf({ search: { status: "other" } })
    return ui.el(
      "nav",
      {},
      ui.el("a", { href: page.hrefSelf() }, "All"),
      ui.el("a", { href: page.hrefSelf({ search: { status: "open" } }) }, "Open"),
    )
  },
})
const filteredApp = App.define({ pages: [filtered] })
// Screens are drawn without the page's layer. Its error screen still needs Theme.
expectTypeOf<ServicesOfTree<typeof filteredApp.tree>>().toEqualTypeOf<LoadingLabel | Theme | Local>()
expectTypeOf<ReadServicesOfTree<typeof filteredApp.tree>>().toEqualTypeOf<LoadingLabel | Theme>()

// A head can follow the services of its level. The app is asked for those no layout provides.
class Skin extends Context.Service<Skin, SubscriptionRef.SubscriptionRef<"light" | "dark">>()("test/Skin") {}
const skinned = Page.define({
  path: "/themed/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed(params.name.length),
  head: {
    uses: { skin: Skin },
    follows: ({ skin }) => ({ mode: skin }),
    compute: (page, services, now) => {
      expectTypeOf(page.params).toEqualTypeOf<{ readonly name: string }>()
      if (page._tag === "Ready") expectTypeOf(page.data).toEqualTypeOf<number>()
      expectTypeOf(services.skin).toEqualTypeOf<SubscriptionRef.SubscriptionRef<"light" | "dark">>()
      expectTypeOf(now.mode).toEqualTypeOf<"light" | "dark">()
      return { htmlAttributes: { "data-theme": now.mode } }
    },
  },
  view: (page, ui) => {
    expectTypeOf(page.data).toEqualTypeOf<number>()
    return ui.el("p", {}, page.data)
  },
})
const skinnedApp = App.define({ pages: [skinned] })
expectTypeOf<Extract<ServicesOfApp<typeof skinnedApp>, Skin>>().toEqualTypeOf<Skin>()
const providedApp = App.define({
  pages: [
    App.layout({
      path: "/themed",
      provides: Layer.effect(Skin, SubscriptionRef.make<"light" | "dark">("light")),
      view: (_, ui) => ui.outlet(),
      pages: [skinned],
    }),
  ],
})
expectTypeOf<Extract<ServicesOfApp<typeof providedApp>, Skin>>().toEqualTypeOf<never>()
type ServicesOfApp<D> =
  D extends Definition<infer _Routes, infer S, infer _R, infer _PR, infer _L, infer _Self> ? S : never
