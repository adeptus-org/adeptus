// @vitest-environment happy-dom
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Cache from "../../src/cache"
import { LATE_QUEUE } from "../../src/screen/Transport"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter, start } from "../../src/web"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"

it("only the first router in a document consumes its buffered no-store resource", async ({ onTestFinished }) => {
  const href = "https://app.test/book"
  let calls = 0
  const title = Query.define("late/web/title", { success: Schema.String, fetch: () => Effect.succeed("book") })
  const cover = Query.define("late/web/cover", {
    success: Schema.String,
    freshness: "http",
    fetch: (_, context) =>
      Effect.sync(() => {
        context.respond(new Headers({ "cache-control": "private, no-store" }))
        return "cover " + ++calls
      }),
  })
  const book = Route.define({
    id: "book",
    query: () => Route.query(title, {}),
    resources: () => ({ cover: Route.query(cover, {}, { delivery: "hydrate-no-store" }) }),
  })
  const ready = Page.template(book, (page, ui) =>
    ui.el(
      "main",
      {},
      ui.stream(page.resources.cover, {
        loading: () => "pending",
        ready: (value) => value,
        error: () => "failed",
      }),
    ),
  )
  const app = WebRouter.define({
    router: routerOf([{ path: "/book", route: book }]),
    pages: { book: { views: { ready } } },
  })
  const shell = DocumentShell.layer(
    '<html><body><div id="root"><!--router-view--></div><!--router-tail--></body></html>',
  )
  const handle = served(ServerRouter.handler(app, { cache: memoryCache }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  expect(response.headers.get("cache-control")).toBe("private, no-store")
  const html = new DOMParser().parseFromString(await response.text(), "text/html")
  const frames = [...html.querySelectorAll("script[data-router-late]")]
  expect(frames).toHaveLength(1)
  expect(html.querySelector<HTMLTemplateElement>("template[data-router-patch]")?.content.textContent).toBe("cover 1")
  // DOMParser leaves scripts inert. Give the browser adapter the queue that
  // the inline bootstrap would have filled before the client module started.
  const items = frames.map((script) => ({ text: script.textContent, at: performance.now() }))
  document.body.innerHTML = html.body.innerHTML
  Reflect.set(window, LATE_QUEUE, { items, listeners: [], ended: true })
  onTestFinished(() => {
    Reflect.deleteProperty(window, LATE_QUEUE)
    document.body.replaceChildren()
  })

  const mount = () =>
    start(app, {
      root: "#root",
      hydrate: true,
      cache: Cache.memory,
      navigation: Navigation.layerMemory(href),
    })
  for (const expected of ["cover 1", "cover 2"]) {
    const router = await mount()
    try {
      await expect
        .poll(() => router.snapshot().screen)
        .toMatchObject({ resources: { cover: { _tag: "Ready", value: expected } } })
      expect(document.querySelector("#root main")?.textContent).toBe(expected)
    } finally {
      await router.dispose()
    }
  }
  expect(calls).toBe(2)
})
