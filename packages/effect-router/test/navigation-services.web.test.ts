// @vitest-environment happy-dom
// Navigator and RouterStatus are built-in services provided by WebRouter and ServerRouter
// to every template component, head, and ref without requiring user Layers.
import { Context, Deferred, Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { expect, it } from "vitest"
import { FormAction, Query, Route } from "../src"
import { Navigation } from "../src/advanced"
import * as Caches from "../src/cache"
import { ServerRouter } from "../src/server"
import { Navigator, Page, RouterStatus, WebRouter } from "../src/web"
import { routerOf } from "./support/router"
import { testCache } from "./support/defaults"
import { headless } from "./support/headless"
import { DocumentShell, served } from "./support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const platformAt = (href: string) =>
  Layer.mergeAll(
    WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(href) }),
    headless,
  )

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 15))

it("Navigator navigates from declarative event handlers without Page.ref or extra Layers", async () => {
  const root = document.createElement("div")
  document.body.replaceChildren(root)

  const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
  const about = Route.define({ id: "about", load: () => Effect.succeed("About") })

  const GoAbout = Page.component(
    { uses: { nav: Navigator } },
    (_props: {}, { nav }, { el }) =>
      el("button", { type: "button", "data-go-about": "", on: { click: () => nav.go("/about") } }, "About"),
  )

  const GoBack = Page.component(
    { uses: { nav: Navigator, status: RouterStatus }, follows: ({ status }) => ({ page: status.page }) },
    (_props: {}, { nav }, { el }) => {
      const previous = Option.map(nav.urlAt(-1), (u) => u.pathname)
      return el(
        "button",
        {
          type: "button",
          "data-go-back": "",
          "data-prev": Option.getOrElse(previous, () => "none"),
          on: { click: () => nav.back },
        },
        "Back",
      )
    },
  )

  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: home }, { path: "/about", route: about }]),
    pages: {
      home: { views: { ready: Page.template(home, (_p, ui) => ui.el("main", {}, GoAbout(ui, {}))) } },
      about: { views: { ready: Page.template(about, (_p, ui) => ui.el("main", {}, GoBack(ui, {}))) } },
    },
  })

  const mounted = await Effect.runPromise(
    built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
  )
  try {
    await tick()
    const router = Context.get(mounted.context, app.router)
    root.querySelector<HTMLButtonElement>("[data-go-about]")!.click()
    await tick()
    expect(router.snapshot().screen.href).toBe("/about")
    expect(root.querySelector<HTMLButtonElement>("[data-go-back]")?.dataset.prev).toBe("/")

    root.querySelector<HTMLButtonElement>("[data-go-back]")!.click()
    await tick()
    expect(router.snapshot().screen.href).toBe("/")
  } finally {
    await Effect.runPromise(mounted.close)
  }
})

it("RouterStatus.page and RouterStatus.link update components reactively", async () => {
  const root = document.createElement("div")
  document.body.replaceChildren(root)

  const gate = Effect.runSync(Deferred.make<string>())
  const slowQ = Query.define("test/nav-services/slow", {
    success: Schema.String,
    fetch: () => Deferred.await(gate),
  })

  const layout = Route.define({ id: "layout", load: () => Effect.succeed(null) })
  const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
  const slow = Route.define({ id: "slow", commit: "when-ready", load: () => Route.query(slowQ, {}) })

  const NavBar = Page.component(
    {
      uses: { status: RouterStatus },
      follows: ({ status }) => ({ page: status.page, slowLink: status.link("/slow") }),
    },
    (_props: {}, _services, { el }, { page, slowLink }) =>
      el(
        "nav",
        { "data-current-href": page.href },
        el(
          "a",
          {
            href: "/slow",
            "data-slow-link": "",
            "aria-busy": slowLink._tag === "Loading" ? "true" : undefined,
          },
          slowLink._tag === "Loading" ? "Loading slow…" : "Slow",
        ),
      ),
  )

  const app = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: home, children: [{ path: "slow", route: slow }] }]),
    pages: {
      layout: {
        views: {
          ready: Page.template(layout, (_p, ui) =>
            ui.el("div", {}, NavBar(ui, {}), ui.el("main", { "data-router-outlet": "" })),
          ),
        },
      },
      home: { views: { ready: Page.template(home, (p, { el }) => el("p", {}, p.data)) } },
      slow: { views: { ready: Page.template(slow, (p, { el }) => el("p", {}, p.data)) } },
    },
  })

  const mounted = await Effect.runPromise(
    built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
  )
  try {
    await tick()
    const router = Context.get(mounted.context, app.router)
    expect(root.querySelector("nav")?.getAttribute("data-current-href")).toBe("/")
    expect(root.querySelector("[data-slow-link]")?.getAttribute("aria-busy")).toBeNull()

    const navFiber = Effect.runFork(router.navigate("/slow"))
    await tick()
    expect(root.querySelector("[data-slow-link]")?.getAttribute("aria-busy")).toBe("true")
    expect(root.querySelector("[data-slow-link]")?.textContent).toBe("Loading slow…")

    await Effect.runPromise(Deferred.succeed(gate, "Loaded"))
    await Effect.runPromise(Effect.ignore(Effect.flatMap(Effect.sync(() => navFiber), (f) => Effect.promise(() => new Promise((r) => setTimeout(r, 20))))))
    expect(root.querySelector("nav")?.getAttribute("data-current-href")).toBe("/slow")
    expect(root.querySelector("[data-slow-link]")?.getAttribute("aria-busy")).toBeNull()
    expect(root.querySelector("[data-slow-link]")?.textContent).toBe("Slow")
  } finally {
    await Effect.runPromise(mounted.close)
  }
})

it("RouterStatus.action tracks form submission Pending and Succeeded declaratively", async () => {
  const root = document.createElement("div")
  document.body.replaceChildren(root)

  const gate = Effect.runSync(Deferred.make<string>())
  const saveForm = FormAction.define({
    input: Schema.Struct({ name: Schema.String }),
    success: Schema.String,
    error: Schema.String,
  })
  const page = Route.define({
    id: "form-page",
    load: () => Effect.succeed("Ready"),
    actions: ({ action }) => ({ save: action({ ...saveForm, run: () => Deferred.await(gate) }) }),
  })

  const SubmitStatusButton = Page.component(
    { uses: { status: RouterStatus }, follows: ({ status }) => ({ save: status.action("save") }) },
    (_props: {}, _services, { el }, { save }) =>
      el(
        "div",
        {},
        el("button", { type: "submit", disabled: save._tag === "Pending", "data-save-btn": "" }, save._tag === "Pending" ? "Saving…" : "Save"),
        el("span", { "data-save-status": "" }, save._tag),
      ),
  )

  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: {
      "form-page": {
        views: {
          ready: Page.template(page, (_p, ui) =>
            ui.el(
              "form",
              { method: "post" },
              ui.el("input", { type: "hidden", name: "intent", value: "save" }),
              ui.el("input", { type: "hidden", name: "name", value: "Cap" }),
              SubmitStatusButton(ui, {}),
            ),
          ),
        },
      },
    },
  })

  const mounted = await Effect.runPromise(
    built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
  )
  try {
    await tick()
    const router = Context.get(mounted.context, app.router)
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Idle")
    const data = new FormData()
    data.set("intent", "save")
    data.set("name", "Cap")
    Effect.runFork(router.submit("/", data))
    await tick()
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Pending")
    expect(root.querySelector<HTMLButtonElement>("[data-save-btn]")?.disabled).toBe(true)

    await Effect.runPromise(Deferred.succeed(gate, "Saved"))
    await tick()
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Succeeded")
    expect(root.querySelector<HTMLButtonElement>("[data-save-btn]")?.disabled).toBe(false)
  } finally {
    await Effect.runPromise(mounted.close)
  }
})

it("ServerRouter renders views using Navigator and RouterStatus with no extra requestLayer", async () => {
  const homeQ = Query.define("test/nav-services/ssr-home", {
    success: Schema.String,
    fetch: () => Effect.succeed("SSR Home"),
  })
  const home = Route.define({ id: "home", load: () => Route.query(homeQ, {}) })

  const Header = Page.component(
    { uses: { nav: Navigator, status: RouterStatus }, follows: ({ status }) => ({ page: status.page }) },
    (_props: {}, { nav }, { el }, { page }) =>
      el(
        "header",
        { "data-ssr-href": page.href },
        el("button", { type: "button", on: { click: () => nav.go("/other") } }, "Other"),
      ),
  )

  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: home }]),
    pages: {
      home: { views: { ready: Page.template(home, (p, ui) => ui.el("main", {}, Header(ui, {}), p.data)) } },
    },
  })

  const handle = served(
    ServerRouter.handler(app, { cache: testCache }),
    DocumentShell.layer("<!doctype html><html><body><!--router-view--><!--router-tail--></body></html>"),
  )
  const response = await Effect.runPromise(
    handle(new Request("https://app.test/?tab=all")).pipe(Effect.provide(headless)),
  )
  const html = await response.text()
  expect(response.status).toBe(200)
  expect(html).toContain('data-ssr-href="/?tab=all"')
  expect(html).toContain("SSR Home")
})
