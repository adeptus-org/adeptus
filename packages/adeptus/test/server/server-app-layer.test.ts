// Services have two lifetimes on the server: the application's, built once and released
// by the entry's dispose, and each request's, built over them and released after its response.
import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { createServerEntry } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"

const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"

class Pool extends Context.Service<Pool, { readonly id: number }>()("appLayer/Pool") {}
class Repo extends Context.Service<Repo, { readonly label: string }>()("appLayer/Repo") {}
class Label extends Query.Service<Label>()("appLayer/Label", { success: Schema.String, error: Schema.Never }) {}

it("builds the application's services once, shares them with each request and releases them on dispose", async () => {
  const events: Array<string> = []
  let opened = 0
  const pool = Layer.effect(
    Pool,
    Effect.acquireRelease(
      Effect.sync(() => {
        events.push("open pool")
        return { id: ++opened }
      }),
      () =>
        Effect.sync(() => {
          events.push("close pool")
        }),
    ),
  )
  // A request's Layer that names the same pool: built over the one the application holds.
  const repo = Layer.effect(
    Repo,
    Effect.acquireRelease(
      Effect.map(Pool, ({ id }) => {
        events.push("open repo")
        return { label: "pool " + id }
      }),
      () =>
        Effect.sync(() => {
          events.push("close repo")
        }),
    ),
  ).pipe(Layer.provide(pool))
  const read = Label.toLayer(() => Effect.map(Repo, ({ label }) => label))
  const home = Route.define({ id: "home", query: () => Route.query(Label, {}) })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: home }]),
    pages: { home: { views: { ready: Page.template(home, (page, { el }) => el("p", {}, page.data)) } } },
  })
  const entry = createServerEntry(app, {
    appLayer: pool,
    requestLayer: () => read.pipe(Layer.provideMerge(repo)),
  })
  expect(events).toEqual([])
  for (const _ of [1, 2]) {
    const response = await entry.render(new Request("https://app.test/"), shell)
    expect(await response.text()).toContain(">pool 1</p>")
  }
  expect(events).toEqual(["open pool", "open repo", "close repo", "open repo", "close repo"])
  await entry.dispose()
  expect(events.at(-1)).toBe("close pool")
  expect(opened).toBe(1)
})
