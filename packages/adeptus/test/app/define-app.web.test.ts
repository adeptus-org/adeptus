// @vitest-environment happy-dom
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, InvalidTree, Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerActions, ServerRouter } from "../../src/server"
import { App, Page, start } from "../../src/web"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const shell = DocumentShell.layer(
  '<html><head><title>Site</title></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>',
)
const address = "https://example.org/trails/Calima"

it("rejects startup with the original view error during hydration", async () => {
  const failure = new Error("cannot adopt the trail")
  let hydrating = false
  const page = Page.define({
    path: "/trails/Calima",
    view: (_, ui) => {
      if (hydrating) throw failure
      return ui.el("h1", {}, "Calima")
    },
  })
  const app = App.define({ pages: [page] })
  const render = served(ServerRouter.handler(app, {}), shell)
  const response = await Effect.runPromise(Effect.provide(render(new Request(address)), headless))
  document.body.innerHTML = new DOMParser().parseFromString(await response.text(), "text/html").body.innerHTML
  try {
    expect(document.querySelector("h1")?.textContent).toBe("Calima")
    hydrating = true
    await expect(
      start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(address) }),
    ).rejects.toBe(failure)
    expect(document.querySelector("#view")?.childElementCount).toBe(0)
  } finally {
    document.body.replaceChildren()
  }
})

it("uses the page descriptor for SSR, head, hydration and typed links", async () => {
  let loads = 0
  const trail = Page.define({
    path: "/trails/:name",
    params: { name: Schema.String },
    load: {
      success: Schema.String,
      run: ({ params }) =>
        Effect.sync(() => {
          loads++
          return params.name
        }),
    },
    ssr: true,
    head: (page) => (page._tag === "Ready" ? { title: "Trail " + page.data } : {}),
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

it.effect("binds a query and a native form to the same page and rejects duplicate paths", () =>
  Effect.gen(function* () {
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
    const render = served(
      ServerRouter.handler(app, {
        actions: [
          ServerActions.bind(edit, "rename", rename, ({ input }) =>
            Effect.sync(() => {
              title = input.title
              return title
            }),
          ),
        ],
      }),
      shell,
    )
    const url = new URL(app.href(edit), address)
    const submit = new Request(url, {
      method: "POST",
      body: new URLSearchParams({ intent: "rename", title: "After" }),
    })
    submit.headers.set("origin", url.origin)
    expect((yield* Effect.provide(render(submit), headless)).status).toBe(303)
    const response = yield* Effect.provide(render(new Request(url)), headless)
    expect(yield* Effect.promise(() => response.text())).toContain("After")
  }),
)

it("links to this screen through its search codec, retaining only other levels' fields across hydration and navigation", async () => {
  const issues = Page.define({
    path: "/teams/:id/issues",
    params: { id: Schema.String },
    search: { page: Schema.optional(Schema.NumberFromString), q: Schema.optional(Schema.String) },
    view: (page, ui) =>
      ui.el(
        "section",
        {},
        ui.el(
          "a",
          { id: "next", href: page.hrefSelf({ search: { page: (page.search.page ?? 1) + 1, q: "a & b" } }) },
          "Next",
        ),
        ui.el("a", { id: "clear", href: page.hrefSelf() }, "Clear"),
      ),
  })
  const layout = App.layout({
    path: "/",
    search: { lang: Schema.String },
    pages: [issues],
    view: (page, ui) =>
      ui.el(
        "div",
        { "data-page": page.under.href },
        ui.el("a", { id: "lang", href: page.hrefSelf({ search: { lang: "es" } }) }, "Español"),
        ui.outlet(),
      ),
  })
  const app = App.define({ pages: [layout] })
  const path = "/teams/Blue%20skies/issues"
  const url = `https://example.org${path}?lang=en&lang=fr&page=2&q=old&extra=discard`
  const render = served(ServerRouter.handler(app, {}), shell)
  const response = await Effect.runPromise(Effect.provide(render(new Request(url)), headless))
  document.body.innerHTML = new DOMParser().parseFromString(await response.text(), "text/html").body.innerHTML
  const href = (selector: string) => document.querySelector(selector)?.getAttribute("href")
  const next = document.querySelector("#next")
  const target = path + "?lang=en&page=3&q=a+%26+b"
  expect(href("#next")).toBe(target)
  expect(href("#clear")).toBe(path + "?lang=en")
  expect(href("#lang")).toBe(path + "?page=2&q=old&lang=es")
  const running = await start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(url) })
  try {
    expect(document.querySelector("#next")).toBe(next)
    await running.navigate(target)
    expect(document.querySelector("[data-page]")?.getAttribute("data-page")).toBe(target)
    expect(href("#next")).toBe(path + "?lang=en&page=4&q=a+%26+b")
    expect(href("#lang")).toBe(path + "?page=3&q=a+%26+b&lang=es")
    await running.navigate(path + "?page=3&q=a+%26+b&lang=es")
    expect(href("#next")).toBe(path + "?lang=es&page=4&q=a+%26+b")
    await running.navigate(path + "?lang=es")
    expect(href("#clear")).toBe(path + "?lang=es")
    expect(href("#lang")).toBe(path + "?lang=es")
  } finally {
    await running.dispose()
    document.body.replaceChildren()
  }
})

it("uses the failed query's head on the server, hydration, navigation and Back", async () => {
  const thread = Query.define("test/thread-title", {
    args: { id: Schema.String },
    success: Schema.String,
    error: Schema.Literal("Missing").annotate({ httpApiStatus: 404 }),
    fetch: ({ id }) => (id === "gone" ? Effect.fail("Missing" as const) : Effect.succeed(id)),
  })
  const page = Page.define({
    path: "/t/:id",
    params: { id: Schema.String },
    query: ({ params }) => Route.query(thread, params),
    onLoadError: "destination",
    head: (state) => {
      if (state._tag === "Ready") return { title: state.data }
      if (state.error._tag === "LoadFailed") return { title: `${state.error.error} ${state.params.id}` }
      return {}
    },
    screens: { error: (_, ui) => ui.el("h1", {}, "Thread not found") },
    view: (state, ui) => ui.el("h1", {}, state.data),
  })
  const app = App.define({ pages: [page] })
  const render = served(ServerRouter.handler(app, {}), shell)
  const url = "https://example.org/t/gone"
  const response = await Effect.runPromise(Effect.provide(render(new Request(url)), headless))
  expect(response.status).toBe(404)
  const doc = new DOMParser().parseFromString(await response.text(), "text/html")
  expect(doc.title).toBe("Missing gone")
  document.body.innerHTML = doc.body.innerHTML
  const original = document.title
  document.title = "A"
  const running = await start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(url) })
  try {
    expect(document.title).toBe("Missing gone")
    await running.navigate("/t/A")
    expect(document.title).toBe("A")
    await running.navigate("/t/gone")
    expect(document.title).toBe("Missing gone")
    await running.navigate("/t/B")
    expect(document.title).toBe("B")
    await running.back()
    await expect.poll(() => document.querySelector("#view h1")?.textContent).toBe("Thread not found")
    expect(document.title).toBe("Missing gone")
  } finally {
    await running.dispose()
    document.title = original
    document.body.replaceChildren()
  }
})

it("prefers page screens for a failed SSR query and an immediate navigation, falling back to app screens elsewhere", async () => {
  const gate = Promise.withResolvers<void>()
  const detail = Query.define("test/page-screens", {
    args: { id: Schema.String },
    success: Schema.String,
    error: Schema.String,
    fetch: ({ id }) =>
      Effect.andThen(id === "slow" ? Effect.promise(() => gate.promise) : Effect.void, Effect.fail("Missing " + id)),
  })
  const issue = Page.define({
    path: "/issues/:id",
    params: { id: Schema.String },
    query: ({ params }) => Route.query(detail, params),
    commit: "immediate",
    screens: {
      loading: ({ params }, ui) => ui.el("p", {}, "Opening " + params.id),
      error: ({ error }, ui) => ui.el("p", {}, error._tag === "LoadFailed" ? error.error : error._tag),
    },
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
  const other = Page.define({
    path: "/other",
    query: () => Route.query(detail, { id: "other" }),
    onLoadError: "destination",
    view: (page, ui) => ui.el("h1", {}, page.data),
  })
  const app = App.define({
    pages: [home, issue, other],
    screens: {
      loading: Page.screen((_, ui) => ui.el("p", {}, "Loading")),
      error: Page.screen((_, ui) => ui.el("p", {}, "App error")),
    },
  })
  const render = served(ServerRouter.handler(app, {}), shell)
  const url = "https://example.org/issues/404"
  const response = await Effect.runPromise(Effect.provide(render(new Request(url)), headless))
  document.body.innerHTML = new DOMParser().parseFromString(await response.text(), "text/html").body.innerHTML
  const failed = document.querySelector("#view p")
  expect(failed?.textContent).toBe("Missing 404")
  const running = await start(app, { root: "#view", hydrate: true, navigation: Navigation.layerMemory(url) })
  try {
    expect(document.querySelector("#view p")).toBe(failed)
    await running.navigate("/")
    const opening = running.navigate("/issues/slow")
    await expect.poll(() => document.querySelector("#view")?.textContent).toBe("Opening slow")
    gate.resolve()
    await opening
    await expect.poll(() => document.querySelector("#view")?.textContent).toBe("Missing slow")
    await running.navigate("/other")
    expect(document.querySelector("#view")?.textContent).toBe("App error")
    expect(document.title).toBe("This page could not be opened")
  } finally {
    gate.resolve()
    await running.dispose()
    document.body.replaceChildren()
  }
})

it.live("draws <html> from a service the head of a page or layout follows, on the server and the browser", () =>
  Effect.gen(function* () {
    class Theme extends Context.Service<Theme, SubscriptionRef.SubscriptionRef<string>>()("test/define/Theme") {}
    const Toggle = Page.component({ uses: { theme: Theme } }, (_: {}, { theme }, ui) =>
      ui.el("i", { on: { click: () => SubscriptionRef.set(theme, "dark") } }),
    )
    const home = Page.define({
      path: "/",
      head: {
        uses: { theme: Theme },
        follows: ({ theme }) => ({ mode: theme }),
        compute: (page, _services, { mode }) => ({ title: page._tag + " " + mode }),
      },
      view: (_, ui) => Toggle(ui, {}),
    })
    const site = App.layout({
      path: "/",
      provides: Layer.effect(Theme, SubscriptionRef.make("light")),
      head: {
        uses: { theme: Theme },
        follows: ({ theme }) => ({ mode: theme }),
        compute: (_page, _services, { mode }) => ({ htmlAttributes: { "data-theme": mode } }),
      },
      view: (_, ui) => ui.outlet(),
      pages: [home],
    })
    const app = App.define({ pages: [site] })
    const url = "https://example.org/"
    const response = yield* Effect.provide(served(ServerRouter.handler(app, {}), shell)(new Request(url)), headless)
    const html = yield* Effect.promise(() => response.text())
    expect(html).toContain('<html data-theme="light">')
    expect(html).toContain("<title>Ready light</title>")

    const root = document.createElement("main")
    document.body.append(root)
    yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
    yield* Effect.acquireRelease(
      Effect.promise(() => start(app, { root, navigation: Navigation.layerMemory(url) })),
      (running) => Effect.promise(() => running.dispose()),
    )
    const theme = () => document.documentElement.dataset.theme
    yield* Effect.promise(() => expect.poll(theme).toBe("light"))
    root.querySelector("i")?.click()
    yield* Effect.promise(() => expect.poll(theme).toBe("dark"))
    expect(document.title).toBe("Ready dark")
  }),
)
