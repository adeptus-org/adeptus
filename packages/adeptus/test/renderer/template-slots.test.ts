// @vitest-environment happy-dom
import { Effect, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter, start } from "../../src/web"
import { parseHTML } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { memoryCache } from "../support/defaults"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const template = '<html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
const href = "https://fixture.test/"
const title = Query.define("spec/slots/title", { success: Schema.String, fetch: () => Effect.succeed("Child") })
const parent = Route.define({ id: "outer", query: () => Route.query(title, {}) })
const page = Route.define({ id: "inner", query: () => Route.query(title, {}) })
const both = { "data-router-outlet": "", "data-router-slot": "" }

for (const [mode, shell] of [
  ["marked", DocumentShell.layer(template)],
  ["parsed", DocumentShell.layerDom({ template, parse: parseHTML })],
] as const) {
  it(`fills only the first reachable layout and frame marker in the ${mode} shell`, async () => {
    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout: parent, index: page }]),
      pages: {
        outer: {
          views: {
            ready: Page.template(parent, (layout, ui) =>
              ui.el(
                "section",
                { title: layout.data },
                ui.el("input", { "data-router-outlet": "" }),
                ui.el(
                  "nav",
                  { "data-router-slot": "" },
                  ui.el("div", { "data-router-outlet": "" }, ui.el("i", { "data-router-outlet": "" })),
                ),
                ui.el("aside", { "data-router-outlet": "" }, ui.el("p", {}, "Layout help")),
              ),
            ),
          },
        },
        inner: {
          views: {
            frame: Page.screen((_, ui) =>
              ui.el("article", {}, ui.el("div", both), ui.el("div", both, ui.el("small", {}, "Frame help"))),
            ),
            ready: Page.template(page, (props, ui) => ui.el("h1", {}, props.data)),
          },
        },
      },
    })
    const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
    const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
    expect(response.status).toBe(200)
    document.body.innerHTML = parseHTML(await response.text()).document.body.innerHTML
    const heading = document.querySelector("#view nav > div > article > div:first-child > h1")
    expect(heading?.textContent).toBe("Child")
    expect(document.querySelectorAll("h1")).toHaveLength(1)
    expect(document.querySelector("aside > p")?.textContent).toBe("Layout help")
    expect(document.querySelector("article > div:nth-child(2) > small")?.textContent).toBe("Frame help")
    if (mode === "marked") {
      const running = await start(app, {
        root: "#view",
        hydrate: true,
        cache: Caches.memory,
        navigation: Navigation.layerMemory(href),
      })
      try {
        await Effect.runPromise(
          running.router.store.update(parent.cacheKey({ params: {}, url: new URL(href) }), () => "Updated"),
        )
        await expect.poll(() => document.querySelector("#view section")?.getAttribute("title")).toBe("Updated")
        expect(document.querySelector("aside > p")?.textContent).toBe("Layout help")
        expect(document.querySelector("#view h1")).toBe(heading)
        expect(document.querySelectorAll("h1")).toHaveLength(1)
      } finally {
        await running.dispose()
      }
    }
  })

  it.effect(`uses a matching root before its descendants in the ${mode} shell`, () =>
    Effect.gen(function* () {
      const app = WebRouter.define({
        router: routerOf([{ path: "/", layout: parent, index: page }]),
        pages: {
          outer: { views: { ready: Page.template(parent, (_, ui) => ui.el("section", both, ui.el("div", both))) } },
          inner: {
            views: {
              frame: Page.screen((_, ui) => ui.el("article", both, ui.el("div", both))),
              ready: Page.template(page, (props, ui) => ui.el("h1", {}, props.data)),
            },
          },
        },
      })
      const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
      const response = yield* Effect.provide(handle(new Request(href)), headless)
      const { document } = parseHTML(yield* Effect.promise(() => response.text()))
      expect(document.querySelector("#view > section > article > h1")?.textContent).toBe("Child")
      expect(document.querySelectorAll("h1")).toHaveLength(1)
    }),
  )
}
