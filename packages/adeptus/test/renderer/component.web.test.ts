// @vitest-environment happy-dom
// A component is handed the services it declared, of the level its page is drawn in:
// in the browser, where a click changes one, and in a server's HTML.
import { Context, Effect, Exit, Layer, Option, Schema, Scope, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import type { ErrorViewProps } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

class Compare extends Context.Service<
  Compare,
  {
    readonly open: SubscriptionRef.SubscriptionRef<boolean>
    readonly toggle: Effect.Effect<void>
  }
>()("test/component/Compare") {
  static readonly layer = Layer.effect(
    Compare,
    Effect.map(SubscriptionRef.make(false), (open) => ({
      open,
      toggle: SubscriptionRef.update(open, (now) => !now),
    })),
  )
}

const compareClickRef = Page.ref<HTMLButtonElement>()(
  Effect.fnUntraced(function* (button, tools) {
    const compare = yield* Compare
    button.addEventListener("click", () => tools.run(compare.toggle), { signal: tools.signal })
  }),
)

/** The header's button: changes the level's service. */
const CompareButton = Page.component(
  { uses: { compare: Compare } },
  (props: { readonly label: string }, _services, ui) =>
    ui.el(
      "button",
      {
        "data-compare-button": "",
        ref: compareClickRef(),
      },
      props.label,
    ),
)

/** Another part of the screen, drawn by another route's page: it says what the service holds. */
const CompareTray = Page.component({ uses: { compare: Compare } }, (_props: {}, { compare }, ui) =>
  ui.el("aside", { "data-compare-tray": "", hidden: !SubscriptionRef.getUnsafe(compare.open) }, "tray"),
)

const frame = Query.define("test/component/frame", { success: Schema.Null, fetch: () => Effect.succeed(null) })
const name = Query.define("test/component/name", { success: Schema.String, fetch: () => Effect.succeed("Tee") })
const shop = Route.define({ id: "shop", query: () => Route.query(frame, {}), provides: Compare.layer })
const product = Route.define({ id: "product", query: () => Route.query(name, {}) })

const site = WebRouter.define({
  router: routerOf([{ path: "/shop", layout: shop, children: [{ path: "p", route: product }] }]),
  pages: {
    shop: {
      views: {
        ready: Page.template(shop, (_page, ui) =>
          ui.el(
            "div",
            {},
            ui.el("header", {}, CompareButton(ui, { label: "Compare" })),
            ui.el("main", { "data-router-outlet": "" }),
          ),
        ),
      },
    },
    product: {
      views: {
        ready: Page.template(product, (page, ui) =>
          ui.el("article", {}, ui.el("h1", {}, page.data), CompareTray(ui, {})),
        ),
      },
    },
  },
})

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("a button in the layout changes a service the page's component reads: neither knows the other", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/shop/p"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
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
    }),
  ))

it("a server writes each component with its level's services, built for the request", async () => {
  const handle = served(
    ServerRouter.handler(site, { cache: testCache }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )
  const html = await Effect.runPromise(
    Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/shop/p")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    ),
  )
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

/** What the whole app is asked for, not a layout: there before any route loads, and after one fails. */
class Help extends Context.Service<
  Help,
  {
    readonly asked: SubscriptionRef.SubscriptionRef<number>
    readonly ask: Effect.Effect<void>
  }
>()("test/component/Help") {}

const HelpButton = Page.component({ uses: { help: Help } }, (_props: {}, { help }, ui) =>
  // The handler returns the Effect: the renderer runs it.
  ui.el("button", { "data-help": "", on: { click: () => help.ask } }, "Help"),
)

class Down extends Schema.TaggedError<Down>()("Down", {}) {}
const broken = Query.define("test/component/broken", {
  success: Schema.String,
  error: Down,
  fetch: () => Effect.fail(new Down()),
})
const failing = Route.define({ id: "failing", query: () => Route.query(broken, {}) })
const helped = WebRouter.define({
  router: routerOf([{ path: "/failing", route: failing }]),
  pages: { failing: { views: { ready: Page.template(failing, (page, ui) => ui.el("p", {}, page.data)) } } },
  // The app's error screen: drawn in no level, with the app's own services.
  screens: {
    error: Page.screen<ErrorViewProps<Down>>()((_page, ui) =>
      ui.el("section", { role: "alert" }, "Could not open this page. ", HelpButton(ui, {})),
    ),
  },
})

it("an error screen's component is handed the app's services, and its event runs an Effect", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const asked = yield* SubscriptionRef.make(0)
      const help = Layer.succeed(Help, { asked, ask: SubscriptionRef.update(asked, (count) => count + 1) })
      const root = document.createElement("main")
      // The app is asked for Help: without it, this Layer is left asking and does not run.
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(helped, { root }).pipe(
            Layer.provide(help),
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/failing"),
              }),
            ),
          ),
          headless,
        ),
      )
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-help]")?.textContent).toBe("Help"))
      root.querySelector<HTMLButtonElement>("[data-help]")!.click()
      root.querySelector<HTMLButtonElement>("[data-help]")!.click()
      yield* Effect.promise(() => expect.poll(() => SubscriptionRef.getUnsafe(asked)).toBe(2))
      yield* mounted.close
    }),
  ))

it("a server writes an error screen's component with the services of its request", async () => {
  const asked = Effect.runSync(SubscriptionRef.make(0))
  const handle = served(
    ServerRouter.handler(helped, {
      cache: testCache,
      requestLayer: () => Layer.succeed(Help, { asked, ask: Effect.void }),
    }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )
  const html = await Effect.runPromise(
    Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/failing")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    ),
  )
  expect(html).toContain("data-help")
})
