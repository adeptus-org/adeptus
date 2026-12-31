// @vitest-environment happy-dom
// Navigator and RouterStatus are built-in services provided by WebRouter and ServerRouter
// to every template component, head, and ref without requiring user Layers.
import { Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, Query, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import * as Caches from "../../src/cache"
import { ServerRouter } from "../../src/server"
import { Form, Navigator, Page, RouterStatus, WebRouter } from "../../src/web"
import { routerOf, routerIn } from "../support/router"
import { eventually } from "../support/eventually"
import { testCache } from "../support/defaults"
import { headless } from "../support/headless"
import { DocumentShell, served } from "../support/served"

const built = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Layer.buildWithScope(layer, scope)
    return { context, close: Scope.close(scope, Exit.void) }
  })

const platformAt = (href: string) =>
  Layer.mergeAll(WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory(href) }), headless)

it.live("Navigator navigates from declarative event handlers without Page.ref or extra Layers", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)

    const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
    const about = Route.define({ id: "about", load: () => Effect.succeed("About") })

    const GoAbout = Page.component({ uses: { nav: Navigator } }, (_props: {}, { nav }, { el }) =>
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
      router: routerOf([
        { path: "/", route: home },
        { path: "/about", route: about },
      ]),
      pages: {
        home: { views: { ready: Page.template(home, (_p, ui) => ui.el("main", {}, GoAbout(ui, {}))) } },
        about: { views: { ready: Page.template(about, (_p, ui) => ui.el("main", {}, GoBack(ui, {}))) } },
      },
    })

    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    root.querySelector<HTMLButtonElement>("[data-go-about]")!.click()
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/about"))
    expect(root.querySelector<HTMLButtonElement>("[data-go-back]")?.dataset.prev).toBe("/")

    root.querySelector<HTMLButtonElement>("[data-go-back]")!.click()
    yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/"))
  }),
)

// When router.navigate resolves, the page and every component that follows
// RouterStatus are drawn: they change in the same frame, never one after the other.
it.live("RouterStatus.page and RouterStatus.link update components reactively", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)

    const gate = yield* Deferred.make<string>()
    const slowQ = Query.define("test/nav-services/slow", {
      success: Schema.String,
      fetch: () => Deferred.await(gate),
    })

    const layout = Route.define({ id: "layout", load: () => Effect.succeed(null) })
    const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
    const slow = Route.define({ id: "slow", commit: "when-ready", query: () => Route.query(slowQ, {}) })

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

    // Released with the test's scope, even when an assertion fails first.
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (mounted) => mounted.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    expect(root.querySelector("nav")?.getAttribute("data-current-href")).toBe("/")
    expect(root.querySelector("[data-slow-link]")?.getAttribute("aria-busy")).toBeNull()

    const navFiber = yield* Effect.forkChild(router.navigate("/slow"))
    yield* eventually(() => root.querySelector("[data-slow-link]")?.getAttribute("aria-busy") === "true")
    expect(root.querySelector("[data-slow-link]")?.textContent).toBe("Loading slow…")

    yield* Deferred.succeed(gate, "Loaded")
    yield* Fiber.join(navFiber)
    // All drawn by the time navigate resolves, with no turn given to anything else.
    expect((yield* router.state).screen.href).toBe("/slow")
    expect(root.querySelector("main")?.textContent).toBe("Loaded")
    expect(root.querySelector("nav")?.getAttribute("data-current-href")).toBe("/slow")
    expect(root.querySelector("[data-slow-link]")?.getAttribute("aria-busy")).toBeNull()
    expect(root.querySelector("[data-slow-link]")?.textContent).toBe("Slow")
  }),
)

it.live("RouterStatus.navigation shows a page-wide progress for any navigation under way", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)

    const gate = yield* Deferred.make<string>()
    const slowQ = Query.define("test/nav-services/slow-progress", {
      success: Schema.String,
      fetch: () => Deferred.await(gate),
    })
    const layout = Route.define({ id: "layout", load: () => Effect.succeed(null) })
    const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
    const slow = Route.define({ id: "slow", commit: "when-ready", query: () => Route.query(slowQ, {}) })

    const seen: Array<string> = []
    const Progress = Page.component(
      { uses: { status: RouterStatus }, follows: ({ status }) => ({ nav: status.navigation }) },
      (_props: {}, _services, { el }, { nav }) => {
        seen.push(nav._tag === "Pending" ? `${nav.href}:${nav.phase}` : "Idle")
        return el("div", {
          role: "progressbar",
          hidden: nav._tag === "Idle",
          "data-href": nav._tag === "Pending" ? nav.href : "",
        })
      },
    )

    const app = WebRouter.define({
      router: routerOf([{ path: "/", layout, index: home, children: [{ path: "slow", route: slow }] }]),
      pages: {
        layout: {
          views: {
            ready: Page.template(layout, (_p, ui) =>
              ui.el("div", {}, Progress(ui, {}), ui.el("main", { "data-router-outlet": "" })),
            ),
          },
        },
        home: { views: { ready: Page.template(home, (p, { el }) => el("p", {}, p.data)) } },
        slow: { views: { ready: Page.template(slow, (p, { el }) => el("p", {}, p.data)) } },
      },
    })

    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    const bar = () => root.querySelector<HTMLElement>("[role=progressbar]")
    // The first screen is drawn while it commits; settled, nothing is under way.
    yield* Effect.promise(() => expect.poll(() => bar()?.hidden).toBe(true))

    const navFiber = yield* Effect.forkChild(router.navigate("/slow"))
    yield* Effect.promise(() => expect.poll(() => bar()?.hidden).toBe(false))
    expect(bar()?.dataset.href).toBe("/slow")

    yield* Deferred.succeed(gate, "Loaded")
    yield* Fiber.join(navFiber)
    yield* Effect.promise(() => expect.poll(() => bar()?.hidden).toBe(true))
    expect(seen).toContain("/slow:loading")
    expect(seen.at(-1)).toBe("Idle")
  }),
)

it.live(
  "RouterStatus.failure tells of a navigation from code that failed where it started, until the next is pending",
  () =>
    Effect.gen(function* () {
      const root = document.createElement("div")
      document.body.replaceChildren(root)

      const gate = yield* Deferred.make<string>()
      const layout = Route.define({ id: "layout", load: () => Effect.succeed(null) })
      const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
      const slow = Route.define({ id: "slow", commit: "when-ready", load: () => Deferred.await(gate) })
      const down = Route.define({ id: "down", commit: "when-ready", load: () => Effect.fail("offline") })
      const moved = Route.define({
        id: "moved",
        commit: "when-ready",
        onLoadError: "destination",
        load: () => Effect.fail("closed"),
      })

      const Notice = Page.component(
        { uses: { nav: Navigator, status: RouterStatus }, follows: ({ status }) => ({ failure: status.failure }) },
        (_props: {}, { nav }, { el }, { failure }) =>
          el(
            "button",
            { type: "button", on: { click: () => nav.go("/down") } },
            failure._tag === "Failed" ? `${failure.href}: ${failure.error.message}` : "Idle",
          ),
      )
      const app = WebRouter.define({
        router: routerOf([
          {
            path: "/",
            layout,
            index: home,
            children: [
              { path: "slow", route: slow },
              { path: "down", route: down },
              { path: "moved", route: moved },
            ],
          },
        ]),
        pages: {
          layout: {
            views: {
              ready: Page.template(layout, (_p, ui) =>
                ui.el("div", {}, Notice(ui, {}), ui.el("main", { "data-router-outlet": "" })),
              ),
            },
          },
          home: { views: { ready: Page.template(home, (p, { el }) => el("p", {}, p.data)) } },
          slow: { views: { ready: Page.template(slow, (p, { el }) => el("p", {}, p.data)) } },
          down: { views: { ready: Page.template(down, (_p, { el }) => el("p", {}, "Down")) } },
          moved: { views: { ready: Page.template(moved, (_p, { el }) => el("p", {}, "Moved")) } },
        },
      })
      const mounted = yield* Effect.acquireRelease(
        built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
        (made) => made.close,
      )
      const router = routerIn(mounted.context, app.router)
      yield* router.firstScreen
      const notice = () => root.querySelector("button")
      expect(notice()?.textContent).toBe("Idle")

      notice()?.click()
      yield* eventually(() => notice()?.textContent === "/down: offline")
      expect((yield* router.state).screen.href).toBe("/")

      // The next navigation clears it once it is pending, before its page is ready.
      const next = yield* Effect.forkChild(router.navigate("/slow"))
      yield* eventually(() => notice()?.textContent === "Idle")
      expect((yield* router.state).screen.href).toBe("/")
      yield* Deferred.succeed(gate, "Loaded")
      yield* Fiber.join(next)

      // A failure shown at its destination is that screen's to tell.
      yield* router.navigate("/moved")
      expect((yield* router.state).screen._tag).toBe("Failed")
      expect(notice()?.textContent).toBe("Idle")
    }),
)

it.live("a page its guard refuses marks the link that was pressed, and unmarks the one that failed before", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)

    const down = Route.define({ id: "down", commit: "when-ready", load: () => Effect.fail("offline") })
    const closed = Route.define({
      id: "closed",
      guard: () => Effect.fail("refused"),
      load: () => Effect.succeed("Closed"),
    })
    const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: home },
        { path: "/down", route: down },
        { path: "/closed", route: closed },
      ]),
      pages: {
        home: {
          views: {
            ready: Page.template(home, (_p, { el }) =>
              el("nav", {}, el("a", { href: "/down" }, "Down"), el("a", { href: "/closed" }, "Closed")),
            ),
          },
        },
        down: { views: { ready: Page.template(down, (_p, { el }) => el("p", {}, "Down")) } },
        closed: { views: { ready: Page.template(closed, (_p, { el }) => el("p", {}, "Closed")) } },
      },
    })
    const link = (href: string) => root.querySelector<HTMLElement>(`a[href="${href}"]`)
    // The browser says which link was pressed; `pressed` stands for it.
    let pressed: Element | null = null
    const navigation = Layer.effect(
      Navigation.Navigation,
      Effect.map(Navigation.makeMemory("https://app.test/"), ({ backend }) =>
        Navigation.Navigation.of({
          ...backend,
          listen: (handlers) =>
            backend.listen({ ...handlers, decide: (request) => handlers.decide({ ...request, source: pressed }) }),
        }),
      ),
    )
    const platform = Layer.mergeAll(WebRouter.platform({ cache: Caches.memory, navigation }), headless)
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platform))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    const press = (href: string, source: Element | null) =>
      Effect.andThen(
        Effect.sync(() => {
          pressed = source
        }),
        // Until the navigation has let go of what it held, after it told its end.
        Effect.andThen(Effect.exit(router.navigate(href)), Effect.sleep("50 millis")),
      )
    const marks = () => ["/down", "/closed"].map((href) => link(href)?.dataset.navigation)

    yield* press("/down", link("/down"))
    expect(marks()).toEqual(["failed", undefined])
    // Refused, pressed on its link: that link says so, and the one before no longer.
    yield* press("/closed", link("/closed"))
    expect(marks()).toEqual([undefined, "failed"])
    // Refused, from code: no link says so.
    yield* press("/down", link("/down"))
    yield* press("/closed", null)
    expect(marks()).toEqual([undefined, undefined])
    expect((yield* router.state).linkFailure?.href).toBe("/closed")
  }),
)

// When router.submit resolves, every component that follows RouterStatus.action shows
// its result: in the same frame as the router learns it.
it.live("RouterStatus.action tracks form submission Pending and Succeeded declaratively", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)

    const gate = yield* Deferred.make<string>()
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
      { uses: { status: RouterStatus }, follows: ({ status }) => ({ save: status.action(page, "save") }) },
      (_props: {}, _services, { el }, { save }) =>
        el(
          "div",
          {},
          el(
            "button",
            { type: "submit", disabled: save._tag === "Pending", "data-save-btn": "" },
            save._tag === "Pending" ? "Saving…" : "Save",
          ),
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

    // Released with the test's scope, even when an assertion fails first.
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (mounted) => mounted.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Idle")
    const data = new FormData()
    data.set("intent", "save")
    data.set("name", "Cap")
    const submission = yield* Effect.forkChild(router.submit("/", data))
    yield* eventually(() => root.querySelector("[data-save-status]")?.textContent === "Pending")
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Pending")
    expect(root.querySelector<HTMLButtonElement>("[data-save-btn]")?.disabled).toBe(true)

    yield* Deferred.succeed(gate, "Saved")
    // Known and drawn by the time submit resolves, with no turn given to anything else.
    expect(yield* Fiber.join(submission)).toBe("Saved")
    expect(root.querySelector("[data-save-status]")?.textContent).toBe("Succeeded")
    expect(root.querySelector<HTMLButtonElement>("[data-save-btn]")?.disabled).toBe(false)
  }),
)

it.effect("ServerRouter renders views using Navigator and RouterStatus with no extra requestLayer", () =>
  Effect.gen(function* () {
    const homeQ = Query.define("test/nav-services/ssr-home", {
      success: Schema.String,
      fetch: () => Effect.succeed("SSR Home"),
    })
    const home = Route.define({ id: "home", query: () => Route.query(homeQ, {}) })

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
    const response = yield* handle(new Request("https://app.test/?tab=all")).pipe(Effect.provide(headless))
    const html = yield* Effect.promise(() => response.text())
    expect(response.status).toBe(200)
    expect(html).toContain('data-ssr-href="/?tab=all"')
    expect(html).toContain("SSR Home")
  }),
)

it.live("keeps results scoped to the declared route even when intents or IDs coincide", () =>
  Effect.gen(function* () {
    const editor = Route.define({
      id: "editor",
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed({ id: "ISS-4" }) }) }),
    })
    const other = Route.define({
      id: "other",
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(42) }) }),
    })
    const foreign = Route.define({
      id: "editor",
      actions: ({ action }) => ({ save: action({ run: () => Effect.succeed(false) }) }),
    })
    const Feedback = Page.component(
      {
        uses: { status: RouterStatus },
        follows: ({ status }) => ({
          issue: status.action(editor, "save"),
          number: status.action(other, "save"),
          unmounted: status.action(foreign, "save"),
        }),
      },
      (_props: {}, _services, ui, { issue, number, unmounted }) =>
        ui.el(
          "p",
          {},
          [
            issue._tag === "Succeeded" ? issue.result.id : issue._tag,
            number._tag === "Succeeded" ? number.result.toFixed() : number._tag,
            unmounted._tag,
          ].join("|"),
        ),
    )
    const app = WebRouter.define({
      router: routerOf([
        { path: "/", route: editor },
        { path: "/other", route: other },
      ]),
      pages: {
        editor: { views: { ready: Page.template(editor, (_, ui) => Feedback(ui, {})) } },
        other: { views: { ready: Page.template(other, (_, ui) => Feedback(ui, {})) } },
      },
    })
    const root = document.createElement("main")
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    yield* router.act(editor, "save", "/")
    yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("ISS-4|Idle|Idle"))
    yield* router.navigate("/other")
    yield* router.act(other, "save", "/other")
    yield* Effect.promise(() => expect.poll(() => root.textContent).toBe("Idle|42|Idle"))
  }),
)

it.live("resets only the submitting form on success and preserves edits made in flight", () =>
  Effect.gen(function* () {
    const root = document.createElement("main")
    document.body.replaceChildren(root)
    yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
    const gate = yield* Deferred.make<void>()
    const editor = Route.define({
      id: "editor",
      actions: ({ action }) => ({
        save: action({
          run: ({ input }) =>
            input.title === "refuse"
              ? Effect.fail("invalid")
              : input.title === "wait"
                ? Deferred.await(gate)
                : Effect.void,
          invalidates: () => [],
        }),
      }),
    })
    const app = WebRouter.define({
      router: routerOf([{ path: "/", route: editor }]),
      pages: {
        editor: {
          views: {
            ready: Page.template(editor, (page, ui) =>
              ui.el(
                "div",
                {},
                ...["one", "two"].map((name) =>
                  ui.el(
                    "form",
                    { id: name },
                    ui.el("input", { name: "title", value: "initial" }),
                    ui.el("button", { ...page.intent("save"), ref: Form.resetOnSuccess() }, "Save"),
                  ),
                ),
              ),
            ),
          },
        },
      },
    })
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    const button = root.querySelector("button")!
    const input = root.querySelector("input")!
    const other = root.querySelector<HTMLInputElement>("#two input")!
    other.value = "other"
    const send = (title: string) => {
      input.value = title
      const fields = new FormData()
      fields.set("intent", "save")
      fields.set("title", title)
      return router.submit("/", fields, button)
    }
    yield* Effect.exit(send("refuse"))
    expect(input.value).toBe("refuse")
    yield* send("success")
    expect(input.value).toBe("initial")
    expect(other.value).toBe("other")
    const pending = yield* Effect.forkChild(send("wait"))
    yield* Effect.promise(() => expect.poll(() => button.getAttribute("aria-busy")).toBe("true"))
    input.value = "new draft"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    yield* Deferred.succeed(gate, undefined)
    yield* Fiber.join(pending)
    expect(input.value).toBe("new draft")
  }),
)

it.live("reports the new path's action on the first read when mounting another instance of the route", () =>
  Effect.gen(function* () {
    const issue = Route.define({
      id: "issue",
      params: Schema.Struct({ id: Schema.String }),
      actions: ({ action }) => ({
        save: action({ run: ({ params }) => Effect.succeed(params.id), invalidates: () => [] }),
      }),
    })
    const received: Array<string> = []
    const app = WebRouter.define({
      router: routerOf([{ path: "/issues/:id", route: issue }]),
      pages: {
        issue: {
          views: {
            ready: (props) => {
              props.actionState(issue, "save", (state) => {
                received.push(props.params.id + "/" + (state._tag === "Succeeded" ? state.result : state._tag))
              })
              return document.createElement("p")
            },
          },
        },
      },
    })
    const root = document.createElement("main")
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/issues/one")))),
      (made) => made.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    yield* router.act(issue, "save", "/issues/one")
    expect(received).toEqual(["one/Idle", "one/Pending", "one/one"])
    received.length = 0
    yield* router.navigate("/issues/two")
    expect(received).toEqual(["two/Idle"])
    received.length = 0
    yield* router.back
    yield* Effect.promise(() => expect.poll(() => received).toEqual(["one/one"]))
  }),
)

/** An app whose layout element follows RouterStatus.page by hand, with `listener`. */
const followingPage = (listener: (element: HTMLElement, href: string) => void) => {
  const layout = Route.define({ id: "layout", load: () => Effect.succeed(null) })
  const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
  const other = Route.define({ id: "other", load: () => Effect.succeed("Other") })
  const watch = Page.ref<HTMLElement>()(
    Effect.fnUntraced(function* (element, tools) {
      const status = yield* RouterStatus
      tools.follow(status.page, (page) => listener(element, page.href))
    }),
  )
  return WebRouter.define({
    router: routerOf([{ path: "/", layout, index: home, children: [{ path: "other", route: other }] }]),
    pages: {
      layout: {
        views: {
          ready: Page.template(layout, (_p, ui) =>
            ui.el("div", {}, ui.el("nav", { ref: watch() }), ui.el("main", { "data-router-outlet": "" })),
          ),
        },
      },
      home: { views: { ready: Page.template(home, (p, { el }) => el("p", {}, p.data)) } },
      other: { views: { ready: Page.template(other, (p, { el }) => el("p", {}, p.data)) } },
    },
  })
}

// A view that follows RouterStatus by hand hears the new page in the step that draws it.
// (Its fiber happened to run in time before the router told it in that step: this keeps
// the guarantee, the component tests above are what failed without it.)
it.live("tells a view that follows RouterStatus.page by hand before navigate resolves", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)
    const app = followingPage((element, href) => element.setAttribute("data-href", href))
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (mounted) => mounted.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    expect(root.querySelector("nav")?.getAttribute("data-href")).toBe("/")
    yield* router.navigate("/other")
    expect(root.querySelector("main")?.textContent).toBe("Other")
    expect(root.querySelector("nav")?.getAttribute("data-href")).toBe("/other")
  }),
)

// Told inside the router's step, a listener that throws is reported: the navigation and
// the page are not taken with it.
it.live("keeps the navigation when a view's RouterStatus listener throws", () =>
  Effect.gen(function* () {
    const root = document.createElement("div")
    document.body.replaceChildren(root)
    const app = followingPage((_element, href) => {
      if (href === "/other") throw new Error("listener broke")
    })
    const mounted = yield* Effect.acquireRelease(
      built(WebRouter.layer(app, { root }).pipe(Layer.provide(platformAt("https://app.test/")))),
      (mounted) => mounted.close,
    )
    const router = routerIn(mounted.context, app.router)
    yield* router.firstScreen
    yield* router.navigate("/other")
    expect((yield* router.state).screen.href).toBe("/other")
    expect(root.querySelector("main")?.textContent).toBe("Other")
  }),
)
