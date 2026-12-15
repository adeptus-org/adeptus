// An app's documents, forms and query endpoints are routes of Effect's HttpRouter:
// composed with the app's other routes, under the same middleware.
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { expect, it } from "vitest"
import { FormAction, Query, Route, Session } from "../../src"
import { DocumentShell, ServerActions, ServerRouter } from "../../src/server"
import { layer as templates } from "../../src/renderer/template"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"

const origin = "https://app.test"
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"

class Greeting extends Query.Service<Greeting>()("routes/Greeting", {
  args: { name: Schema.String },
  success: Schema.String,
  error: Schema.Never,
}) {}
const greeting = Query.endpoint(Greeting, {
  path: "/_data/greeting",
  onTransportError: () => {
    throw new Error("offline")
  },
})
const sign = FormAction.define({
  input: Schema.Struct({ name: Schema.String }),
  success: Schema.String,
  error: Schema.Never,
})
const home = Route.define({
  id: "home",
  query: () => Route.query(Greeting, { name: "Ada" }),
  actions: ({ action }) => ({ sign: action({ ...sign }) }),
})
const app = WebRouter.define({
  router: routerOf([{ path: "/", route: home }]),
  pages: { home: { views: { ready: Page.template(home, (page, { el }) => el("h1", {}, page.data)) } } },
})
const actions = [ServerActions.bind(home, "sign", sign, ({ input }) => Effect.succeed("signed " + input.name))]
const reads = Greeting.toLayer(({ name }) => Effect.succeed("Hello " + name))

const Stamped = HttpRouter.middleware(
  (served) => Effect.map(served, HttpServerResponse.setHeader("x-stamped", "yes")),
  { global: true },
)

it("serves documents, forms and queries as HttpRouter routes, beside the app's own and under its middleware", async () => {
  const routes = ServerRouter.routes(app, { queries: [greeting], actions, requestLayer: () => Layer.empty }).pipe(
    HttpRouter.provideRequest(Layer.mergeAll(DocumentShell.layer(shell), Session.anonymous, templates, reads)),
  )
  const health = HttpRouter.add("GET", "/health", HttpServerResponse.text("ok"))
  const { handler, dispose } = HttpRouter.toWebHandler(Layer.mergeAll(routes, health, Stamped), { disableLogger: true })
  try {
    const document = await handler(new Request(origin + "/"))
    expect(document.status).toBe(200)
    expect(document.headers.get("x-stamped")).toBe("yes")
    expect(document.headers.get("content-type")).toContain("text/html")
    expect(await document.text()).toMatch(/<h1[^>]*>Hello Ada<\/h1>/)

    const own = await handler(new Request(origin + "/health"))
    expect([await own.text(), own.headers.get("x-stamped")]).toEqual(["ok", "yes"])

    const read = await handler(
      new Request(origin + "/_data/greeting?" + new URLSearchParams({ args: JSON.stringify({ name: "Lin" }) })),
    )
    expect([await read.json(), read.headers.get("x-stamped")]).toEqual(["Hello Lin", "yes"])

    const submitted = await handler(
      new Request(origin + "/", {
        method: "POST",
        headers: { origin, accept: "application/vnd.adeptus.action+json" },
        body: new URLSearchParams({ intent: "sign", name: "Ada" }),
      }),
    )
    expect(await submitted.json()).toEqual({ _tag: "Success", value: "signed Ada" })
    expect(submitted.headers.get("x-stamped")).toBe("yes")

    const unknown = await handler(new Request(origin + "/missing"))
    expect(unknown.status).toBe(404)
    expect(unknown.headers.get("x-stamped")).toBe("yes")
  } finally {
    await dispose()
  }
})
