import { Deferred, Effect, Schema } from "effect"
import { Window } from "happy-dom"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"

it("patches the payload's own document before client startup, including when the integration renamed its id", async () => {
  const href = "https://fixture.test/item?order=a"
  const gate = Effect.runSync(Deferred.make<void>())
  const title = Query.define("payload-id/title", { success: Schema.String, fetch: () => Effect.succeed("Title") })
  const count = Query.define("payload-id/count", {
    success: Schema.Number,
    fetch: () => Effect.as(Deferred.await(gate), 42),
  })
  const page = Route.define({
    id: "item",
    query: () => Route.query(title, {}),
    resources: () => ({ count: Route.query(count, {}) }),
  })
  const app = WebRouter.define({
    router: routerOf([{ path: "/item", route: page }]),
    pages: {
      item: {
        views: {
          ready: Page.template(page, (page, ui) =>
            ui.el(
              "main",
              {},
              ui.stream(page.resources.count, {
                loading: () => "pending",
                ready: (value) => value,
                error: () => "failed",
              }),
            ),
          ),
        },
      },
    },
  })
  const shell = DocumentShell.layer("<html><body><!--router-view--><!--router-tail--></body></html>")
  const handle = served(ServerRouter.handler(app, { cache: testCache }), shell)
  const response = await Effect.runPromise(Effect.provide(handle(new Request(href)), headless))
  await Effect.runPromise(Deferred.succeed(gate, undefined))
  const html = await response.text()
  for (const [id, url, expected] of [
    ["router-state", href, "42"],
    ["custom:state", href, "42"],
    ["custom:state", href + "b", "pending"],
  ]) {
    const window = new Window({
      url,
      settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
    })
    try {
      window.document.write(html.replace('id="router-state"', `id="${id}"`))
      expect(window.document.getElementById(id)).toBeTruthy()
      expect(window.document.querySelector("[data-router-region]")?.textContent).toBe(expected)
      expect(window.document.querySelector("template[data-router-patch]")).toBeNull()
    } finally {
      await window.happyDOM.close()
    }
  }
})
