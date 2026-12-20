import { Context, Effect, Schema } from "effect"
import { expectTypeOf } from "vitest"
import { Query, Route, type ReadServicesOfTree, type ServicesOfTree } from "../../src"
import type { ServerCheck } from "../../src/server"
import { App, Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"

class Browser extends Context.Service<Browser, string>()("view/Browser") {}
class Label extends Context.Service<Label, string>()("view/Label") {}
class Access extends Context.Service<Access, string>()("view/Access") {}
class Drafts extends Query.Service<Drafts>()("view/Drafts", { success: Schema.String }) {}
const title = Page.component({ uses: { browser: Browser } }, (_: {}, { browser }, ui) => ui.el("h1", {}, browser))
const pending = Page.component({ uses: { label: Label } }, (_: {}, { label }, ui) => ui.el("p", {}, label))
const draft = Page.define({
  path: "/area/draft",
  ssr: false,
  query: () => Route.query(Drafts, {}),
  guard: () => Effect.asVoid(Access),
  screens: { loading: (_, ui) => pending(ui, {}) },
  view: (_, ui) => title(ui, {}),
})
const site = App.define({ pages: [draft] })
expectTypeOf<ReadServicesOfTree<typeof site.tree>>().toEqualTypeOf<Label | Access>()
expectTypeOf<ServicesOfTree<typeof site.tree>>().toEqualTypeOf<Browser | Label | Access | Drafts>()
expectTypeOf<ServerCheck<typeof site, [], [], Label | Access>>().toEqualTypeOf<"ok">()

const layoutView = (_: unknown, ui: Page.TemplateUI) => ui.el("main", {}, title(ui, {}), ui.outlet())
const onlyLocal = App.layout({ path: "/area", view: layoutView, pages: [draft] })
const local = App.define({ pages: [onlyLocal] })
expectTypeOf<ReadServicesOfTree<typeof local.tree>>().toEqualTypeOf<Label | Access>()

const publicPage = Page.define({ path: "/area/public", view: (_, ui) => ui.el("p", {}) })
const both = App.layout({ path: "/area", view: layoutView, pages: [draft, publicPage] })
const mixed = App.define({ pages: [both] })
expectTypeOf<ReadServicesOfTree<typeof mixed.tree>>().toEqualTypeOf<Browser | Label | Access>()

const parent = Route.define({ id: "parent", ssr: false })
const item = Route.define({ id: "item" })
const separate = WebRouter.define({
  router: routerOf([{ path: "/", layout: parent, index: item }]),
  pages: {
    parent: { views: { ready: Page.template(parent, (_, ui) => ui.outlet()) } },
    item: { views: { ready: Page.template(item, (_, ui) => title(ui, {})) } },
  },
})
expectTypeOf<ReadServicesOfTree<typeof separate.tree>>().toBeNever()
expectTypeOf<ServicesOfTree<typeof separate.tree>>().toEqualTypeOf<Browser>()
