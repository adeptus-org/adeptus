// @vitest-environment happy-dom
// A view is told just before another page is drawn, with the page that comes: the
// document is still as the reader left it, whatever started the navigation.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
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

it("the page that goes and the layout that stays are told before the document changes, a page that came is not", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const shell = Route.define({ id: "shell", load: () => Effect.void })
      const list = Route.define({ id: "list", load: () => Effect.succeed("list") })
      const item = Route.define({
        id: "item",
        params: Schema.Struct({ id: Schema.String }),
        load: () => Effect.succeed("item"),
      })
      // What each was told, and what the document showed as it was told.
      const told: Array<string> = []
      const root = document.createElement("main")
      const seen = () => root.querySelector("h1")?.textContent
      const watchBefore = Page.ref<HTMLElement, "shell" | "list" | "item">()((_element, who, tools) =>
        Effect.sync(() => {
          tools.beforePage((next) => {
            if (who === "shell") told.push(`shell: ${next.routeId} ${next.href}, showing ${seen()}`)
            else if (who === "list") told.push(`list: ${next.routeId} ${String(next.params["id"])}, showing ${seen()}`)
            else told.push(`item: ${next.routeId}, showing ${seen()}`)
          })
        }),
      )
      const site = WebRouter.define({
        router: routerOf([
          {
            path: "/",
            layout: shell,
            children: [
              { path: "list", route: list },
              { path: "items/:id", route: item },
            ],
          },
        ]),
        pages: {
          shell: {
            views: {
              ready: Page.template(shell, (_page, ui) =>
                ui.el("div", { ref: watchBefore("shell") }, ui.el("main", { "data-router-outlet": "" })),
              ),
            },
          },
          list: {
            views: { ready: Page.template(list, (_page, ui) => ui.el("h1", { ref: watchBefore("list") }, "List ")) },
          },
          item: {
            views: {
              ready: Page.template(item, (page, ui) =>
                ui.el("h1", { ref: watchBefore("item") }, `Item ${page.params.id}`),
              ),
            },
          },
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
      yield* Effect.promise(() => expect.poll(seen).toBe("List "))
      // Nobody is told of the page they were drawn with.
      expect(told).toEqual([])
      yield* router.navigate("/items/7")
      yield* Effect.promise(() => expect.poll(seen).toBe("Item 7"))
      // Both were told while the list was still in the document, with the page that came.
      expect(told.toSorted()).toEqual(["list: item 7, showing List ", "shell: item /items/7, showing List "])
      // Back is a navigation as any other; the list that went is told nothing more.
      told.length = 0
      yield* router.back
      yield* Effect.promise(() => expect.poll(seen).toBe("List "))
      expect(told.toSorted()).toEqual(["item: list, showing Item 7", "shell: list /list, showing Item 7"])
      yield* mounted.close
    }),
  ))
