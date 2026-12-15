// @vitest-environment happy-dom
// Reconciling <details> and <dialog> preserves user-toggled `open` state when the template
// does not control it, during both hydration and subsequent in-place updates.
import { Effect, Exit, Layer, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

it("preserves user-opened <details> and focus inside it across hydration and in-place updates", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = Query.define("test/details-open/catalog", {
        success: Schema.String,
        fetch: () => Effect.succeed("ready"),
      })
      const catalog = Route.define({
        id: "catalog",
        search: Schema.Struct({ min: Schema.optionalKey(Schema.String) }),
        query: () => Route.query(query, {}),
      })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route: catalog }]),
        pages: {
          catalog: {
            views: {
              ready: Page.template(catalog, (page, ui) =>
                ui.el(
                  "section",
                  {},
                  ui.el(
                    "details",
                    { class: "filters" },
                    ui.el("summary", {}, "Filters"),
                    ui.el("input", { type: "range", name: "min", value: page.search.min ?? "0" }),
                  ),
                  ui.el("p", { "data-result": "" }, `${page.data}:${page.search.min ?? "0"}`),
                ),
              ),
            },
          },
        },
      })

      // Render real SSR HTML, then simulate the user opening <details> before hydration completes.
      const handle = served(
        ServerRouter.handler(app, { cache: testCache }),
        DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>"),
      )
      const response = yield* Effect.provide(handle(new Request("https://app.test/")), headless)
      const html = yield* Effect.promise(() => response.text())
      const parsed = new DOMParser().parseFromString(html, "text/html")
      document.body.innerHTML = parsed.body.innerHTML
      const root = document.querySelector("main")!
      const ssrDetails = root.querySelector<HTMLDetailsElement>("details.filters")!
      ssrDetails.setAttribute("open", "")

      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(app, { root, hydrate: true }).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* app.router.pipe(Effect.provide(mounted.context))

      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-result]")?.textContent).toBe("ready:0"))
      const details = root.querySelector<HTMLDetailsElement>("details.filters")!
      const input = root.querySelector<HTMLInputElement>("input[name=min]")!
      // Hydration adopted the SSR node and preserved the user's open <details>.
      expect(details).toBe(ssrDetails)
      expect(details.hasAttribute("open")).toBe(true)

      // Focus the input inside <details> and update the screen in place via search params.
      input.focus()
      expect(document.activeElement).toBe(input)
      yield* router.navigate("/?min=50", { history: "replace" })
      yield* Effect.promise(() => expect.poll(() => root.querySelector("[data-result]")?.textContent).toBe("ready:50"))

      // Same <details> stays open and the input keeps focus without manual restoration.
      expect(root.querySelector("details.filters")).toBe(details)
      expect(details.hasAttribute("open")).toBe(true)
      expect(document.activeElement).toBe(input)

      yield* mounted.close
      document.body.replaceChildren()
    }),
  ))

it("still respects explicit `open` transitions when the template declares `open`", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = Query.define("test/details-open/controlled", {
        args: Schema.Struct({ expanded: Schema.String }),
        success: Schema.String,
        fetch: ({ expanded }) => Effect.succeed(expanded),
      })
      const route = Route.define({
        id: "controlled",
        search: Schema.Struct({ expanded: Schema.optionalKey(Schema.String) }),
        query: ({ search }) => Route.query(query, { expanded: search.expanded ?? "no" }),
      })
      const app = WebRouter.define({
        router: routerOf([{ path: "/", route }]),
        pages: {
          controlled: {
            views: {
              ready: Page.template(route, (page, ui) =>
                ui.el(
                  "details",
                  { open: page.data === "yes" },
                  ui.el("summary", {}, "Panel"),
                  ui.el("p", {}, page.data),
                ),
              ),
            },
          },
        },
      })

      const root = document.createElement("main")
      const mounted = yield* built(
        Layer.provide(
          WebRouter.layer(app, { root }).pipe(
            Layer.provide(
              WebRouter.platform({
                cache: Caches.memory,
                navigation: Navigation.layerMemory("https://app.test/?expanded=yes"),
              }),
            ),
          ),
          headless,
        ),
      )
      const router = yield* app.router.pipe(Effect.provide(mounted.context))

      yield* Effect.promise(() => expect.poll(() => root.querySelector("p")?.textContent).toBe("yes"))
      expect(root.querySelector("details")?.hasAttribute("open")).toBe(true)

      yield* router.navigate("/?expanded=no", { history: "replace" })
      yield* Effect.promise(() => expect.poll(() => root.querySelector("p")?.textContent).toBe("no"))
      expect(root.querySelector("details")?.hasAttribute("open")).toBe(false)

      yield* mounted.close
    }),
  ))
