import type { Article } from "./article-model"

export const architecture: ReadonlyArray<Article> = [
  {
    slug: "screen-first",
    title: "Screen-first architecture",
    summary:
      "Adeptus represents the current screen as a typed value. Each route can wait for essential data before committing a navigation or show a loading view first.",
    group: "Architecture",
    sections: [
      {
        id: "why-screen-first",
        title: "What screen-first means",
        body: "When a reader clicks a link, the router can prepare the destination while the current screen stays interactive. By default it waits for essential data and the lazy view module before committing the new URL and screen. Secondary resources can still be loading when the screen reaches `Ready`.",
        list: [
          "**Browser feedback.** With native precommit, the browser keeps the navigation pending while the page prepares. [Browser support](/docs/navigation-drivers#browser-support) explains how emulation differs.",
          "**Interruption.** A newer navigation interrupts the previous decision, including its guards and its wait for data. A shared load can continue for another reader.",
          "**Route policies.** Use `commit` to choose when to change the URL and `onLoadError` to choose where to show a failure.",
          "**Typed views.** A ready view receives the route’s data, decoded parameters and search values. Loading and failure screens have their own views.",
          "**Inspection.** You can inspect the router’s screen in DevTools and assert its state in an in-memory test.",
        ],
      },
      {
        id: "screen-state-machine",
        title: "The Screen state machine",
        body: "The router exposes the current `Screen` as a tagged union. Use `Match.valueTags` from `effect` to handle each state. A pending navigation can coexist with the current screen.",
        table: {
          headers: ["Screen variant", "When the router produces it"],
          rows: [
            [
              "`Ready`",
              "Matched route whose essential `query`/`load` data and lazy view module are both ready. Carries `screenId`, `data`, `layouts`, and `resources`.",
            ],
            [
              "`Loading`",
              'Shown on routes with `commit: "immediate"` or on an initial load when no previous screen exists yet.',
            ],
            [
              "`Failed`",
              "A loader or lazy view failed and the route committed to the destination. Drawn inside the innermost ancestor layout that succeeded.",
            ],
            [
              "`Invalid`",
              "The URL matched a route path, but `params` or `search` failed Effect Schema decoding. Never retried automatically.",
            ],
            ["`NotFound`", "No route in `Route.tree` matched the path."],
          ],
        },
        callout: {
          kind: "note",
          body: "A guard can return `Route.redirect(...)` to choose a different destination. In native precommit mode the router can use `NavigationPrecommitController.redirect()`. On the server, the browser receives an HTTP redirect.",
        },
      },
      {
        id: "commit-and-error-policies",
        title: "Control commit timing and error placement",
        body: "For a link or programmatic navigation, `commit` controls when the URL changes. The router can show a load failure at the origin only while the URL is still there. Once the address has changed, including on Back or Forward, the failure appears at the destination.",
        table: {
          headers: ["Combination", "UX behavior & best use case"],
          rows: [
            [
              '`commit: "when-ready"` + `onLoadError: "origin"` *(default)*',
              "The current page stays interactive while the destination loads. On failure, the URL stays put and the originating link can display the error.",
            ],
            [
              '`commit: "when-ready"` + `onLoadError: "destination"`',
              "Waits for data before swapping, but if a record is genuinely missing (like a 404 article or deleted project), commits a shareable `Failed` screen at the target URL.",
            ],
            [
              '`commit: "immediate"`',
              "Moves the URL and paints the route's `loading` view right away, then swaps to `Ready` (or `Failed`) once data and views arrive. This works best for heavy dashboards with rich skeletons.",
            ],
            [
              "`onLoadError: (err) => ...`",
              'Decide dynamically per error tag: keep network timeouts at `"origin"`, send `MissingProject` to `"destination"`.',
            ],
          ],
        },
        file: "src/project.ts · excerpt",
        code: `import { Match } from "effect"

export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(ProjectById, params),
  commit: "when-ready",
  onLoadError: (error) => Match.value(error).pipe(
    Match.withReturnType<"destination" | "origin">(),
    Match.tag("MissingProject", () => "destination"),
    Match.orElse(() => "origin"),
  ),
})`,
      },
      {
        id: "getting-the-most",
        title: "How to get the most out of screen-first",
        body: "For an article, the title and text might be essential. Comments can arrive later. Decide what makes each destination useful before choosing which reads block navigation.",
        list: [
          "**Put the identity of the page in `query`**: the title, primary record, or permissions that determine whether the page even exists. That way 404s and redirects resolve *before* the screen swaps.",
          "**Put slower secondary panels in `resources`**: comments, activity feeds, related items, or weather widgets. They start loading in parallel, stream out of order on SSR, and render through `ui.stream` with isolated loading and error states.",
          "**Load the view in parallel.** With `Page.lazy`, the router can load the view module alongside the route query.",
          "**Put shareable UI state in `search` schemas**: tabs, sort order, and filters. Changing a search param reuses the same `screenId`, keeps layouts and `provides` layers alive, and updates the view in place.",
        ],
      },
      {
        id: "outlet-plan-and-head",
        title: "Which views stay mounted",
        body: "The renderer compares the next screen with the mounted branch. When the layouts and screen identity match, a `Keep` plan updates the existing view. A search change or query refresh can use this path.\n\nWhen the reader opens a sibling page, a `Mount` plan keeps matching ancestor layouts and replaces the child in `[data-router-outlet]`. Put state that should survive that move in the shared layout.",
        callout: {
          kind: "tip",
          body: "The router acquires the next branch’s service scopes before releasing the old branch. A shared layout can keep its `provides` layer alive while the reader moves between its children.",
        },
      },
    ],
  },
  {
    slug: "navigation-drivers",
    startsFrom: "quick-start",
    title: "Navigation API & in-memory",
    summary:
      "Adeptus separates routing from where history lives. Run the exact same app on the browser's native Navigation API in production, or completely in memory for SSR, deterministic Effect tests, and embedded hosts.",
    group: "Architecture",
    sections: [
      {
        id: "two-ways-to-run",
        title: "Two ways to run Adeptus",
        body: "The router reads and changes history through the `Navigation` service in `@adeptus/core/navigation`. Both drivers run the same route definitions, guards and loaders. Use the memory driver to test decisions and a browser to verify focus, scrolling and native navigation behavior.",
        table: {
          headers: ["Driver", "How it works & when to use it"],
          rows: [
            [
              "**Browser Navigation API** (`layerBrowser`)",
              "Uses `window.navigation` to handle eligible links, forms and history traversals. Supports native precommit where available and restores marked scroll containers.",
            ],
            [
              "**In-Memory** (`layerMemory` / `makeMemory`)",
              "Keeps history entries and their state in memory. Use it for server rendering, tests or a host that manages its own navigation.",
            ],
          ],
        },
      },
      {
        id: "browser-navigation-api",
        title: "Browser Navigation API driver",
        body: 'The web entry uses `layerBrowser` when you call `start(app, { root: "#view" })`. In native mode, Adeptus registers a `precommitHandler`. The browser can keep its loading indicator and Stop button active while the router prepares a link navigation. A redirect can change the destination within that navigation.\n\nIf the reader presses Stop before commit or follows a different link, the router interrupts its guards and stops waiting for data. An abandoned load gets a five-second grace period. A compatible reader can join it during that time. If it is still running without readers when the grace period ends, the router interrupts the load. A new navigation to a load that has run for 10 seconds starts it again instead of joining it, unless something other than a navigation or a prefetch waits for it. Following a link again therefore retries a request that hangs. Forward the supplied `signal` to `fetch` so the request can abort too.\n\nWhen the Navigation API is available without precommit, Adeptus emulates the wait. Without the Navigation API, ordinary links in server-rendered HTML still work as full document navigations. See [browser support](/docs/navigation-drivers#browser-support) for the differences.',
        list: [
          "**Cancellation.** A second link can supersede a pending navigation. Use Stop during native precommit or Escape during emulation.",
          '**Scroll containers, not just `window`**: Mark any scrollable sidebar or pane with `data-router-scroll="sidebar"` and Adeptus saves and restores its scroll offset per history entry, cleaning up automatically when an entry is disposed.',
          "**Deliberate focus management**: Mark your page's primary heading with `data-router-focus` (and `tabindex=\"-1\"`) so keyboard and screen-reader focus lands there after a navigation. Without a mark, the outlet itself takes the focus. A field the reader focused in a layout keeps it, and search-param updates leave the focus alone. A hidden live region announces each new screen's title.",
          "**History-scoped snapshots**: Routes with `persist: true` store eligible query data directly on the Navigation API's history entry state, partitioned by the current `Session` identity.",
        ],
      },
      {
        id: "browser-support",
        subsection: true,
        title: "Browser support and navigationMode",
        body: '`navigationMode` in the `start` or `WebRouter.platform` options picks the commit mode: `"auto"` (the default) uses `native` where the browser has a precommit handler and `emulated` elsewhere; `"emulated"` forces the emulation, which is useful to test both modes in one browser; `"native"` asks for native and still falls back to emulated where the browser lacks it.\n\nThe emulated mode cancels the browser\'s `navigate` event, loads with the URL where it was, then repeats the navigation to commit. Two things differ: the browser has no navigation under way while the data loads, so its Stop button stops nothing (Escape cancels the pending navigation instead); and the cancelled first navigation fires the window\'s `navigateerror` with an `AbortError`, which is expected and not a failure of your app.',
        table: {
          headers: ["Browser", "What happens"],
          rows: [
            [
              "Navigation API with `NavigationPrecommitController`",
              "`native`: the browser holds the navigation; Stop and the tab spinner follow it.",
            ],
            [
              "Navigation API without native precommit",
              "`emulated`: same screens and policies; Escape stops a pending navigation.",
            ],
            [
              "Browsers without the Navigation API",
              "`start` fails with `NavigationUnsupported`. Server-rendered and static HTML remains readable. Links load full documents. Native form posts need a server that handles them. A `spa` project has no server HTML, so show a message from the failed `start`.",
            ],
          ],
        },
        file: "src/entry.client.ts · force the emulation",
        check: "compile",
        code: `import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, { root: "#view", hydrate: true, navigationMode: "emulated" })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "in-memory-driver",
        title: "In-memory driver",
        body: "Use the in-memory Navigation service to test a router without a browser. `layerMemory` provides the service to the router. For direct assertions, `makeMemory` returns a controller with the service in `backend` and methods for inspecting the history, including `entries()`, `index()`, `url()` and `state()`. Entry state is copied with `structuredClone`.",
        file: "test/navigation.test.ts",
        code: `import { Effect, Layer, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Route, Router, Session } from "@adeptus/core"
import { layerMemory } from "@adeptus/core/navigation"
import { Renderer, Store } from "@adeptus/core/advanced"

const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  search: Schema.Struct({ tab: Schema.optional(Schema.Literals(["overview", "notes"])) }),
  load: ({ params }) => Effect.succeed(params.id),
})
class Projects extends Router.Service<Projects>()(
  "test/Projects",
  Route.tree([{ path: "/projects/:id", route: project }]),
) {}

const memory = Projects.layer.pipe(
  Layer.provide(Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)),
)

it.effect("navigates in memory", () =>
  Effect.gen(function* () {
    const router = yield* Projects
    yield* router.navigate("/projects/atlas?tab=notes")
    const current = (yield* router.state).screen
    expect(current._tag).toBe("Ready")
    expect(current.href).toBe("/projects/atlas?tab=notes")
  }).pipe(Effect.provide(memory)),
)`,
        callout: {
          kind: "tip",
          body: "Pair `layerMemory` with Effect's `TestClock` to test expiration or delayed resources without waiting for real time to pass.\n\nFor apps built with `App.define` or `WebRouter.define`, [Testing](/docs/testing#test-navigation) shows how `Testing.router(app)` from `@adeptus/core/testing` supplies the history, store, session and renderer.",
        },
      },
      {
        id: "embedded-and-multi-router",
        title: "Beyond full-page browser apps",
        body: "For a widget with its own history, pass a navigation layer to `start` or `WebRouter.platform`. The initial URL selects the first route. Navigating in memory leaves the host page's address bar and history alone. When you supply `navigation`, the router ignores `navigationMode`.\n\nAn in-memory history moves only when code asks it to. Call `running.navigate(href)` from the host, or return `nav.go(href)` from an event handler with the `Navigator` service. It doesn't hear links or forms: the browser, or the host's own Adeptus router, follows an `<a href>` or submits a `<form>` in the widget. Use buttons to navigate inside the widget, and keep links for addresses of the host page.\n\nIf your own code catches the widget's links, say which one was pressed. Give `start` the `backend` of `makeMemory` as its `Navigation` service and run the Effect `backend.navigate(url, navigateOptions(\"auto\", RouterInfo.make({}), { source: link }))`. That link then gets `data-navigation` as it would with the browser's history.\n\nThe widget still shares the document. A page's `head` takes the host's title while it is on screen, so leave `head` out of the widget's pages. An address no page matches, or a page that fails to load, sets a title too. After a navigation, the focus goes to the first `[data-router-focus]` of the whole document: pass `focus`, as below, to look only inside the widget.\n\nAdeptus has no history that keeps a widget's address in the host's URL. When a widget needs links, forms and a title of its own, put it in an iframe.",
        file: "src/entry.client.ts · in-memory history",
        check: "compile",
        code: `import { layerMemory } from "@adeptus/core/navigation"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, {
  root: "#view",
  navigation: layerMemory("https://app.test/"),
  focus: () => document.querySelector<HTMLElement>("#view [data-router-focus]"),
})
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
    ],
  },
]
