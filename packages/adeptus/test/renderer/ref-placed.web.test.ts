// @vitest-environment happy-dom
// A template's element refs run once their view is in the document: what a ref
// measures, focuses or looks up around itself is there.
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("a layout's and a page's refs find their elements in the document, on the first screen and after a navigation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const shell = Route.define({ id: "shell", load: () => Effect.void })
      const list = Route.define({ id: "list", load: () => Effect.succeed("list") })
      const item = Route.define({ id: "item", load: () => Effect.succeed("item") })
      // What each ref found as it ran: whether it was in the document, and what was around it.
      const found: Array<string> = []
      const seen = Page.ref<HTMLElement, string>()((element, name) =>
        Effect.sync(() => {
          found.push(
            `${name}: ${element.isConnected ? "in" : "out of"} the document, under ${element.closest("[data-shell]") ? "the shell" : "nothing"}`,
          )
        }),
      )
      const root = document.createElement("main")
      document.body.replaceChildren(root)
      const site = WebRouter.define({
        router: routerOf([
          {
            path: "/",
            layout: shell,
            children: [
              { path: "list", route: list },
              { path: "item", route: item },
            ],
          },
        ]),
        pages: {
          shell: {
            views: {
              ready: Page.template(shell, (_page, ui) =>
                ui.el("div", { "data-shell": "", ref: seen("shell") }, ui.el("main", { "data-router-outlet": "" })),
              ),
            },
          },
          list: { views: { ready: Page.template(list, (_page, ui) => ui.el("h1", { ref: seen("list") }, "List")) } },
          item: { views: { ready: Page.template(item, (_page, ui) => ui.el("h1", { ref: seen("item") }, "Item")) } },
        },
      })
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/list") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* site.router.pipe(Effect.provide(mounted.context))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("h1")?.textContent).toBe("List"))
      expect(found).toEqual(["shell: in the document, under the shell", "list: in the document, under the shell"])
      found.length = 0
      yield* router.navigate("/item")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("h1")?.textContent).toBe("Item"))
      expect(found).toEqual(["item: in the document, under the shell"])
      yield* mounted.close
      document.body.replaceChildren()
    }),
  ))
