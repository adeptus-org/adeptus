// @vitest-environment happy-dom
// A component is handed the services it declared, of the level its page is drawn in:
// in the browser, where a click changes one, and in a server's HTML.
import { Context, Effect, Exit, Layer, Option, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../src"
import { Navigation } from "../src/advanced"
import { ServerRouter } from "../src/server"
import { Page, WebRouter } from "../src/web"
import { routerOf } from "./support/router"
import * as Caches from "../src/cache"
import { testCache } from "./support/defaults"
import { headless } from "./support/headless"
import { DocumentShell, served } from "./support/served"

class Compare extends Context.Service<Compare, {
  readonly open: SubscriptionRef.SubscriptionRef<boolean>
  readonly toggle: Effect.Effect<void>
}>()("test/component/Compare") {
  static readonly layer = Layer.effect(Compare, Effect.map(SubscriptionRef.make(false), (open) => ({
    open, toggle: SubscriptionRef.update(open, (now) => !now),
  })))
}

/** The header's button: changes the level's service. */
const CompareButton = Page.component({ uses: { compare: Compare } },
  (props: { readonly label: string }, { compare }, ui) =>
    ui.el("button", {
      "data-compare-button": "",
      ref: (button, tools) => button.addEventListener("click", () => tools.run(compare.toggle), { signal: tools.signal }),
    }, props.label))

/** Another part of the screen, drawn by another route's page: it says what the service holds. */
const CompareTray = Page.component({ uses: { compare: Compare } },
  (_props: {}, { compare }, ui) =>
    ui.el("aside", { "data-compare-tray": "", hidden: !SubscriptionRef.getUnsafe(compare.open) }, "tray"))

const frame = Query.define("test/component/frame", { success: Schema.Null, fetch: () => Effect.succeed(null) })
const name = Query.define("test/component/name", { success: Schema.String, fetch: () => Effect.succeed("Tee") })
const shop = Route.define({ id: "shop", load: () => Route.query(frame, {}), provides: [Compare.layer] })
const product = Route.define({ id: "product", load: () => Route.query(name, {}) })

const site = WebRouter.define({
  router: routerOf([{ path: "/shop", layout: shop, children: [{ path: "p", route: product }] }]),
  pages: {
    shop: { views: { ready: Page.template(shop, (_page, ui) =>
      ui.el("div", {}, ui.el("header", {}, CompareButton(ui, { label: "Compare" })), ui.el("main", { "data-router-outlet": "" }))) } },
    product: { views: { ready: Page.template(product, (page, ui) =>
      ui.el("article", {}, ui.el("h1", {}, page.data), CompareTray(ui, {}))) } },
  },
})

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("a button in the layout changes a service the page's component reads: neither knows the other", () =>
  Effect.runPromise(Effect.gen(function*() {
    const root = document.createElement("main")
    const mounted = yield* built(Layer.provide(WebRouter.layer(site, { root })
      .pipe(Layer.provide(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/shop/p") }))), headless))
    const router = yield* site.router.pipe(Effect.provide(mounted.context))
    yield* Effect.promise(() => expect.poll(() => root.querySelector("h1")?.textContent).toBe("Tee"))
    const screen = router.snapshot().screen
    if (screen._tag !== "Ready") throw new Error("expected a ready screen")
    // The one instance of the level, as the router holds it.
    const compare = Context.getUnsafe(Option.getOrThrow(router.servicesOf(screen)), Compare)
    expect(SubscriptionRef.getUnsafe(compare.open)).toBe(false)
    expect(root.querySelector<HTMLElement>("[data-compare-tray]")?.hidden).toBe(true)
    root.querySelector<HTMLButtonElement>("[data-compare-button]")!.click()
    yield* Effect.promise(() => expect.poll(() => SubscriptionRef.getUnsafe(compare.open)).toBe(true))
    yield* mounted.close
  })))

it("a server writes each component with its level's services, built for the request", async () => {
  const handle = served(ServerRouter.handler(site, { cache: testCache }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"))
  const html = await Effect.runPromise(Effect.provide(Effect.flatMap(handle(new Request("https://app.test/shop/p")), (response) =>
    Effect.promise(() => response.text())), headless))
  expect(html).toContain("data-compare-button")
  expect(html).toContain("<h1>Tee</h1>")
  // Closed, as the level starts: the tray is written hidden.
  expect(html).toMatch(/<aside[^>]*data-compare-tray[^>]*hidden/)
})

it("drawn apart from any page, a component takes the services of the ui it is given", () => {
  const open = Effect.runSync(SubscriptionRef.make(true))
  const tray = CompareTray(Page.ui(Context.make(Compare, { open, toggle: Effect.void })), {})
  expect(tray.attrs["hidden"]).toBe(false)
  // In a level without its service it says which one is missing.
  expect(() => CompareTray(Page.ui(Context.empty()), {})).toThrow("test/component/Compare")
})
