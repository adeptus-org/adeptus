// @vitest-environment happy-dom
// A new query on a page whose data is read from it keeps the page: what the reader
// typed and where the focus is stay, and the page is told its new data and key.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { Page, WebRouter } from "../../src/web"
import { routerOf, wholeRouter } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const search = Route.define({
  id: "search",
  search: Schema.Struct({ q: Schema.String }),
  load: ({ search }) => Effect.succeed(`results for ${search.q}`),
})

const routes = routerOf([{ path: "/search", route: search }])

const navigation = () =>
  WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/search?q=x") })

it("keeps the page, its field and its focus when only the query its data reads changes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const site = WebRouter.define({
        router: routes,
        pages: {
          search: {
            views: {
              ready: Page.template(search, (page, ui) =>
                ui.el("section", {}, ui.el("input", { "aria-label": "Draft" }), ui.el("p", {}, page.data)),
              ),
            },
          },
        },
      })
      const root = document.createElement("main")
      document.body.append(root)
      const mounted = yield* built(
        Layer.provide(WebRouter.layer(site, { root }).pipe(Layer.provide(navigation())), headless),
      )
      const router = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      yield* Effect.promise(() => expect.poll(() => root.querySelector("p")?.textContent).toBe("results for x"))
      const field = root.querySelector("input")!
      field.value = "keep me"
      field.focus()
      const before = router.snapshot().screen.screenId
      yield* router.navigate("/search?q=a")
      yield* Effect.promise(() => expect.poll(() => root.querySelector("p")?.textContent).toBe("results for a"))
      expect(router.snapshot().screen.screenId).toBe(before)
      expect(root.querySelector("input")).toBe(field)
      expect(field.value).toBe("keep me")
      expect(document.activeElement).toBe(field)
      yield* mounted.close
      root.remove()
    }),
  ))

it("tells a page kept across a new query the store key of its new data", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const keys: Array<string> = []
      const drawn: Array<string> = []
      const site = WebRouter.define({
        router: routes,
        pages: {
          search: {
            views: {
              ready: (props) => {
                drawn.push(props.dataKey.name)
                props.onUpdate((next) => {
                  keys.push(next.dataKey.name)
                })
                return props.document.createTextNode(props.data)
              },
            },
          },
        },
      })
      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(WebRouter.layer(site, { root }).pipe(Layer.provide(navigation())), headless),
      )
      const app = yield* wholeRouter(site.router).pipe(Effect.provide(mounted.context))
      yield* Effect.promise(() => expect.poll(() => drawn.length).toBe(1))
      yield* app.navigate("/search?q=a")
      const key = search.cacheKey({ params: {}, search: { q: "a" }, url: new URL("https://app.test/search?q=a") })
      yield* Effect.promise(() => expect.poll(() => keys).toEqual([key.name]))
      expect(drawn).toHaveLength(1)
      expect(drawn[0]).not.toBe(key.name)
      yield* mounted.close
    }),
  ))
