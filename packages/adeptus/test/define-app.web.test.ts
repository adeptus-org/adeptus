// @vitest-environment happy-dom
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction, InvalidTree, Query, Route } from "../src"
import { Navigation } from "../src/advanced"
import { ServerActions, ServerRouter } from "../src/server"
import { App, Page, start } from "../src/web"
import { headless } from "./support/headless"
import { DocumentShell, served } from "./support/served"

const shell = DocumentShell.layer(
  '<html><head><title>Site</title></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>',
)
const address = "https://example.org/trails/Calima"

it("uses the page descriptor for SSR, head, hydration and typed links", async () => {
  let loads = 0
  const trail = Page.define({
    path: "/trails/:name",
    params: { name: Schema.String },
    load: ({ params }) => Effect.sync(() => {
      loads++
      return params.name
    }),
    ssr: true,
    dataSchema: Schema.String,
    head: ({ data }) => ({ title: "Trail " + data }),
    view: (page, { el }) => el("h1", {}, page.data),
  })
  const home = Page.define({
    path: "/",
    view: (page, { el }) => el("a", { href: page.href(trail, { name: "Lake trail" }) }, "Lake"),
  })
  const app = App.define({ pages: [home, trail] })
  const render = served(ServerRouter.handler(app, {}), shell)
  const response = await Effect.runPromise(Effect.provide(render(new Request(address)), headless))
  const html = await response.text()
  expect(html).toContain("<title>Trail Calima</title>")
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML
  const first = document.querySelector("h1")
  expect(first?.textContent).toBe("Calima")
  const running = await start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(address) })
  try {
    expect(document.querySelector("h1")).toBe(first)
    expect(loads).toBe(1)
    await running.navigate(app.href(home))
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/trails/Lake%20trail")
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})

it("binds a query and a native form to the same page and rejects duplicate paths", async () => {
  const rename = FormAction.define({
    input: Schema.Struct({ title: Schema.String }),
    success: Schema.String,
    error: Schema.String,
  })
  let title = "Before"
  const titleQuery = Query.define("test/title", { success: Schema.String, fetch: () => Effect.succeed(title) })
  const edit = Page.define({
    path: "/edit",
    query: () => Route.query(titleQuery, {}),
    actions: ({ action }) => ({ rename: action(rename) }),
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  expect(() => App.define({ pages: [edit, edit] })).toThrow(InvalidTree)
  const app = App.define({ pages: [edit] })
  const render = served(ServerRouter.handler(app, {
    actions: [ServerActions.bind(edit, "rename", rename, ({ input }) => Effect.sync(() => {
      title = input.title
      return title
    }))],
  }), shell)
  const url = new URL(app.href(edit), address)
  const submit = new Request(url, {
    method: "POST",
    body: new URLSearchParams({ intent: "rename", title: "After" }),
  })
  submit.headers.set("origin", url.origin)
  expect((await Effect.runPromise(Effect.provide(render(submit), headless))).status).toBe(303)
  const response = await Effect.runPromise(Effect.provide(render(new Request(url)), headless))
  expect(await response.text()).toContain("After")
})
