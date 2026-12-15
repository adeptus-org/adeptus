// @vitest-environment happy-dom
// A view's `url` follows the screen on display: when only its query changes in place,
// and when another page is drawn under a layout that stays.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import type { ViewTools } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const frame = Query.define("test/view-url/frame", {
  success: Schema.Null,
  staleTime: "1 hour",
  fetch: () => Effect.succeed(null),
})
const tab = Schema.Struct({ tab: Schema.optional(Schema.String) })

it("in a screen updated in place, its template and its tools read the address it is at now", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      // One entry of the cache whatever its query: only the query changes, so the screen stays.
      const board = Route.define({ id: "board", search: tab, query: () => Route.query(frame, {}) })
      const held: { tools?: ViewTools; mounted: number; updates: Array<string> } = { mounted: 0, updates: [] }
      const holdTools = Page.ref<HTMLHeadingElement>()((_element, tools) =>
        Effect.sync(() => {
          held.tools = tools
          held.mounted++
        }),
      )
      const site = WebRouter.define({
        router: routerOf([{ path: "/board", route: board }]),
        pages: {
          board: {
            views: {
              ready: Page.template(board, (page, ui) =>
                ui.el(
                  "h1",
                  {
                    "data-search": page.url.search,
                    ref: holdTools(),
                  },
                  page.search.tab ?? "none",
                ),
              ),
            },
          },
        },
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/board"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      const heading = () => root.querySelector("h1")
      yield* Effect.promise(() => expect.poll(() => heading()?.textContent).toBe("none"))
      const element = heading()
      const screenId = router.snapshot().screen.screenId
      yield* router.navigate("/board?tab=notes", { history: "replace" })
      yield* Effect.promise(() => expect.poll(() => heading()?.textContent).toBe("notes"))
      // The same screen and the same element: it was updated, not drawn anew.
      expect(router.snapshot().screen.screenId).toBe(screenId)
      expect(heading()).toBe(element)
      // Its template was described with the address it is at now,
      expect(heading()?.getAttribute("data-search")).toBe("?tab=notes")
      // and its tools, read when they are asked, say the same.
      expect(held.tools?.url.search).toBe("?tab=notes")
      expect(held.tools?.url).toBe(held.tools?.url)
      yield* mounted.close
    }),
  ))

it("a layout that stays reads the address of the page now under it, and hears the actions sent from it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const shell = Route.define({ id: "shell", query: () => Route.query(frame, {}) })
      const one = Route.define({ id: "one", load: () => Effect.succeed("one") })
      const two = Route.define({
        id: "two",
        load: () => Effect.succeed("two"),
        actions: ({ action }) => ({ save: action({ run: () => Effect.sleep("20 millis") }) }),
      })
      const heard: Array<string> = []
      const held: { tools?: ViewTools } = {}
      const watchSave = Page.ref<HTMLDivElement>()((_element, tools) =>
        Effect.sync(() => {
          held.tools = tools
          tools.actionState(two, "save", (state) => {
            heard.push(state._tag)
          })
        }),
      )
      const site = WebRouter.define({
        router: routerOf([
          {
            path: "/",
            layout: shell,
            children: [
              { path: "one", route: one },
              { path: "two", route: two },
            ],
          },
        ]),
        pages: {
          shell: {
            views: {
              ready: Page.template(shell, (page, ui) =>
                ui.el(
                  "div",
                  {
                    "data-at": page.url.pathname,
                    ref: watchSave(),
                  },
                  ui.el("main", { "data-router-outlet": "" }),
                ),
              ),
            },
          },
          one: { views: { ready: Page.template(one, (page, ui) => ui.el("h1", {}, page.data)) } },
          two: { views: { ready: Page.template(two, (page, ui) => ui.el("h1", {}, page.data)) } },
        },
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(site, { root }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/one") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      const layout = () => root.querySelector<HTMLElement>("[data-at]")
      yield* Effect.promise(() => expect.poll(() => layout()?.dataset.at).toBe("/one"))
      const element = layout()
      yield* router.navigate("/two")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("h1")?.textContent).toBe("two"))
      // The layout stayed, and both its template and its tools are at the new page's address.
      expect(layout()).toBe(element)
      yield* Effect.promise(() => expect.poll(() => layout()?.dataset.at).toBe("/two"))
      expect(held.tools?.url.pathname).toBe("/two")
      // An action sent from the page it now has under it: the layout hears it run.
      heard.length = 0
      yield* router.act(two, "save", "/two", {})
      yield* Effect.promise(() => expect.poll(() => heard).toContain("Pending"))
      yield* mounted.close
    }),
  ))
