// @vitest-environment happy-dom
// A layout is given the page on screen under it, with its params decoded: its template
// is described again when another page is drawn there, and a server writes it the same.
import { Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import type { PageInfo } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const frame = Query.define("test/under/frame", { success: Schema.Null, fetch: () => Effect.succeed(null) })
const ProductId = Schema.NumberFromString
const scene = Route.define({ id: "scene", query: () => Route.query(frame, {}) })
const product = Route.define({
  id: "product",
  params: Schema.Struct({ id: ProductId }),
  query: () => Route.query(frame, {}),
})
const about = Route.define({ id: "about", query: () => Route.query(frame, {}) })

const app = () => {
  const drawn = { scene: 0 }
  const told: Array<PageInfo> = []
  const watchPage = Page.ref<HTMLDivElement>()((_element, tools) =>
    Effect.sync(() => {
      tools.onPage((info) => {
        told.push(info)
      })
    }),
  )
  const site = WebRouter.define({
    router: routerOf([
      {
        path: "/shop",
        layout: scene,
        children: [
          { path: "products/:id", route: product },
          { path: "about", route: about },
        ],
      },
    ]),
    pages: {
      scene: {
        views: {
          ready: Page.template(scene, (page, ui) => {
            drawn.scene++
            // Typed by the route it is asked for: `id` is a number, decoded by its schema.
            const backdrop = Option.match(Page.paramsOf(page.under, product), {
              onNone: () => "none",
              onSome: ({ id }) => `product ${id + 1}`,
            })
            return ui.el(
              "div",
              { "data-under": page.under.routeId ?? "", "data-backdrop": backdrop, ref: watchPage() },
              ui.el("main", { "data-router-outlet": "" }),
            )
          }),
        },
      },
      product: {
        views: {
          ready: Page.template(product, (page, ui) =>
            ui.el("h1", {}, `Product ${page.params.id}`, ui.el("i", {}, page.under.routeId ?? "")),
          ),
        },
      },
      about: { views: { ready: Page.template(about, (_page, ui) => ui.el("h1", {}, "About")) } },
    },
  })
  return { site, drawn, told }
}

it("a layout's template is described with the page under it, and again when another is drawn there", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { site, drawn, told } = app()
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/shop/products/7"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* site.router.pipe(Effect.provide(mounted.context))
      const layout = () => root.querySelector<HTMLElement>("[data-under]")
      yield* Effect.promise(() => expect.poll(() => layout()?.dataset.backdrop).toBe("product 8"))
      // A page's own is itself.
      expect(root.querySelector("i")?.textContent).toBe("product")
      const element = layout()
      yield* router.navigate("/shop/products/9")
      yield* Effect.promise(() => expect.poll(() => layout()?.dataset.backdrop).toBe("product 10"))
      yield* router.navigate("/shop/about")
      yield* Effect.promise(() => expect.poll(() => layout()?.dataset.under).toBe("about"))
      // Another route's page: its params are not the product's.
      expect(layout()?.dataset.backdrop).toBe("none")
      // The layout itself stayed: the same element, described again for each page.
      expect(layout()).toBe(element)
      // Once for each page, and no more: nothing of its own changed.
      expect(drawn.scene).toBe(3)
      // And `onPage` says the params too.
      expect(told.at(-1)).toEqual({ routeId: "about", href: "/shop/about", params: {} })
      expect(told.some((info) => info.routeId === "product" && info.params["id"] === 9)).toBe(true)
      yield* mounted.close
    }),
  ))

it("a server writes the layout with the page of the request under it", async () => {
  const { site } = app()
  const handle = served(
    ServerRouter.handler(site, { cache: testCache }),
    DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
  )
  const html = await Effect.runPromise(
    Effect.provide(
      Effect.flatMap(handle(new Request("https://app.test/shop/products/41")), (response) =>
        Effect.promise(() => response.text()),
      ),
      headless,
    ),
  )
  expect(html).toMatch(/data-under="product" data-backdrop="product 42"/)
})
