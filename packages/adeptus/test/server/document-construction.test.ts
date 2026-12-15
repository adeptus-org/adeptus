// A server draws every document with a router of its own: what it makes for each one is
// paid on every request. Under three layouts, each with a query, a document starts no
// fiber for what it makes (the router's pieces, the request's store and history, the
// views' static status, the shell): only for the work it runs at once.
import { Effect, Layer, Schema, Supervisor } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"

const label = (name: string) =>
  Query.define("construction/" + name, {
    args: { id: Schema.String },
    success: Schema.String,
    fetch: ({ id }) => Effect.succeed(name + " " + id),
  })
const [A, B, C, P] = ["a", "b", "c", "page"].map(label)
const params = { id: Schema.String }
const item = Page.define({
  path: "/a/:id/b/c/item",
  params,
  query: ({ params }) => Route.query(P, params),
  view: (page, { el }) => el("article", {}, el("h1", {}, page.data)),
})
const c = App.layout({
  path: "/a/:id/b/c",
  params,
  query: ({ params }) => Route.query(C, params),
  pages: [item],
  view: (page, { el, outlet }) => el("section", {}, el("h2", {}, page.data), outlet()),
})
const b = App.layout({
  path: "/a/:id/b",
  params,
  query: ({ params }) => Route.query(B, params),
  pages: [c],
  view: (page, { el, outlet }) => el("section", {}, el("h2", {}, page.data), outlet()),
})
const a = App.layout({
  path: "/a/:id",
  params,
  query: ({ params }) => Route.query(A, params),
  pages: [b],
  view: (page, { el, outlet }) => el("main", {}, el("nav", {}, page.data), outlet()),
})
const app = App.define({ pages: [a] })
const shell = "<html><body><div id='view'><!--router-view--></div><!--router-tail--></body></html>"

it("draws a document under three layouts without a fiber for each piece it makes", async () => {
  const started: Array<unknown> = []
  const counting: Supervisor.Supervisor = {
    onStart: (fiber) => {
      started.push(fiber)
    },
    onEnd: () => {},
    onBlock: () => {},
    onUnblock: () => {},
  }
  const entry = createServerEntry(app, { appLayer: Layer.succeed(Supervisor.Supervisor, counting) })
  const draw = async (id: string) => {
    const response = await entry.render(new Request("https://app.test/a/" + id + "/b/c/item"), shell)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain("page " + id)
  }
  // The first request builds the application's services.
  await draw("0")
  started.length = 0
  await draw("1")
  // 38 when the request built its history and store as Layers and the views' status ran a fiber per ref.
  expect(started.length).toBeLessThanOrEqual(34)
  await entry.dispose()
})
