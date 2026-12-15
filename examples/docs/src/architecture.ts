import type { Article } from "./article-model"

export const architecture: ReadonlyArray<Article> = [
  {
    slug: "screen-first",
    title: "Screen-first architecture",
    summary:
      "Adeptus models the entire screen as a typed state machine: the router decides what the next screen is, with its data and its view code, before it touches the URL or the DOM.",
    group: "Architecture",
    sections: [
      {
        id: "why-screen-first",
        title: "What screen-first means",
        body: "Waiting for data before showing the next page is not new: React Router and Remix run route loaders before they render the destination, and a framework that fetches inside components moves the URL first and fills the page in afterwards. Adeptus takes the first approach and makes the whole decision a value the router owns.\n\nThe router owns the **Screen**: a single, schema-typed value representing what the user is looking at. A screen never reaches `Ready` until *both* its essential data and its lazy view code have loaded. What sets Adeptus apart is how that decision is held and who sees it:",
        list: [
          "**The browser's own pending state**: in Chromium the navigation is held by the Navigation API's precommit handler, so the address bar, the tab spinner and the Stop button belong to the browser while the data loads. Elsewhere the router [emulates it](/docs/navigation-drivers#browser-support).",
          "**Interruption by fibers**: a newer navigation or Stop interrupts the decision (guards and the wait for data) as an Effect fiber. A stale answer can never replace the current screen.",
          "**Per-route policies**: `commit` chooses whether the URL waits or moves at once, and `onLoadError` whether a failure stays at the origin or is shown at the destination, per route and even per error type.",
          "**No half-rendered pages**: a view only runs for a `Ready` screen, so `page.data`, `page.params`, and `page.search` are always present and validated, never `undefined | Loading | Error`.",
          "**One state machine everywhere**: server rendering, the browser outlet, DevTools time-travel and in-memory tests read the same `Screen` values.",
        ],
      },
      {
        id: "screen-state-machine",
        title: "The Screen state machine",
        body: "At any instant, the router's state holds exactly one `Screen` variant. Every variant is an Effect Schema tagged union (`_tag`), which means the exact same state machine drives server rendering, browser outlets, DevTools time-travel, and headless tests.",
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
          body: "Redirects are intentionally *not* a `Screen`. A `guard` returning `Route.redirect(...)` resolves before any screen commits. It uses `NavigationPrecommitController.redirect()` in native browser mode or HTTP `302` on the server.",
        },
      },
      {
        id: "commit-and-error-policies",
        title: "Control commit timing and error placement",
        body: "Screen-first navigation gives you two orthogonal levers on every route: **when** the URL and screen swap (`commit`), and **where** a failure appears (`onLoadError`). Together they cover almost every real-world UX pattern without manual state.",
        table: {
          headers: ["Combination", "UX behavior & best use case"],
          rows: [
            [
              '`commit: "when-ready"` + `onLoadError: "origin"` *(default)*',
              "The current screen stays interactive while the next page prepares. If the request fails, the URL never moves and the clicked link shows the error. This is ideal for transient network failures and list-to-detail clicks.",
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
        code: `export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(ProjectById, params),
  commit: "when-ready",
  onLoadError: (error) =>
    error._tag === "MissingProject" ? "destination" : "origin",
})`,
      },
      {
        id: "getting-the-most",
        title: "How to get the most out of screen-first",
        body: "The biggest trap when coming from SPA routers is putting *every* fetch into the route's primary `query`, or putting *nothing* there. Screen-first shines when you split data by what the user needs to see immediately versus what can arrive a beat later:",
        list: [
          "**Put the identity of the page in `query`**: the title, primary record, or permissions that determine whether the page even exists. That way 404s and redirects resolve *before* the screen swaps.",
          "**Put slower secondary panels in `resources`**: comments, activity feeds, related items, or weather widgets. They start loading in parallel, stream out of order on SSR, and render through `ui.stream` with isolated loading and error states.",
          "**Use `Page.lazy` freely**: Adeptus fetches lazy view modules in parallel with your route's `query`, so code-splitting never causes a two-step waterfall or a blank flash.",
          "**Put shareable UI state in `search` schemas**: tabs, sort order, and filters. Changing a search param reuses the same `screenId`, keeps layouts and `provides` layers alive, and updates the view in place.",
        ],
      },
      {
        id: "outlet-plan-and-head",
        title: "Minimal DOM updates with OutletPlan",
        body: "When a new screen commits, Adeptus doesn't blindly re-render from the root. A pure planner (`OutletPlan.plan`) diffs the currently mounted branch against the incoming `Screen` and produces either a `Keep` or `Mount` plan:\n\nIf the layouts and `screenId` match (such as a search parameter change or a query refresh), the router issues a `Keep` plan. Nothing unmounts; input values, scroll positions, and open panels stay untouched, and views only update if `data`, `resources`, or `search` actually changed.\n\nWhen navigating between sibling pages under a shared layout, the router issues a `Mount` plan that keeps every matching ancestor layout intact and swaps only the inner `[data-router-outlet]`. Even `<title>`, `<html>` attributes, and `<meta>` tags are coordinated cleanly by `HeadOwnership`, so nested layouts and multiple outlets on one document never clobber each other.",
        callout: {
          kind: "tip",
          body: "Because `provides` layers are reference-counted with Effect's `RcMap`, Adeptus acquires the next screen's branch leases *before* releasing the previous screen. Shared ancestor services are never torn down and re-created during navigation.",
        },
      },
    ],
  },
  {
    slug: "navigation-drivers",
    title: "Navigation API & in-memory",
    summary:
      "Adeptus separates routing from where history lives. Run the exact same app on the browser's native Navigation API in production, or completely in memory for SSR, deterministic Effect tests, and embedded hosts.",
    group: "Architecture",
    sections: [
      {
        id: "two-ways-to-run",
        title: "Two ways to run Adeptus",
        body: "Most web frameworks hardwire themselves to `window.history.pushState` and global `popstate` listeners, an API designed in 2010 that forces routers to monkey-patch links, fight browser scroll restoration, and mock half the DOM just to write a test.\n\nIn Adeptus, history is an Effect service port (`Navigation` in `@adeptus/core/navigation`). The core router engine never touches `window` directly. Instead, you plug in one of two first-class drivers. Every single guarantee (schemas, guards, fiber interruption, `when-ready` commits, optimistic actions, `Journal` events) works identically on both.",
        table: {
          headers: ["Driver", "How it works & when to use it"],
          rows: [
            [
              "**Browser Navigation API** (`layerBrowser`)",
              "Built natively on `window.navigation`. Intercepts links, forms, Back/Forward, and redirects using the platform's own navigation lifecycle, with native precommit, `AbortSignal` fiber interruption, and scroll-container restoration.",
            ],
            [
              "**In-Memory** (`layerMemory` / `makeMemory`)",
              "Zero DOM, zero browser APIs. Maintains a real `back / at / forward` entry stack in memory with `structuredClone` state and identical `FiberHandle` interruption. Powers SSR, millisecond-fast Effect tests, and embedded/desktop hosts.",
            ],
          ],
        },
      },
      {
        id: "browser-navigation-api",
        title: "Browser Navigation API driver",
        body: 'When you call `start(app, { root: "#view" })` (or compose `WebRouter.platform` with `WebRouter.layer`), Adeptus uses `layerBrowser`. Unlike legacy `history.pushState` routers, `window.navigation` lets the browser itself stay in charge of navigation lifecycles:\n\nOn browsers with `NavigationPrecommitController` (Chromium 141+, the `native` commit mode), Adeptus intercepts navigations inside `precommitHandler`. While your guards, loaders and lazy views run, the browser\'s own tab spinner and Stop button stay active. Redirects resolve via `controller.redirect()` without starting a second navigation.\n\nPressing Stop, or starting a newer navigation, interrupts the navigation\'s *decision*: its guards and its wait for data stop, and the URL and screen stay as they were. A load that already started is not cut at once. It goes on into the store for a grace period of five seconds, so a retry or a second click joins it instead of starting over, and is then interrupted, aborting the `signal` your fetch received.\n\nOn browsers that implement the Navigation API without precommit (such as Safari 26.2, the `emulated` mode), Adeptus emulates the precommit so `commit: "when-ready"` and `onLoadError: "origin"` behave the same. The [browser support](/docs/navigation-drivers#browser-support) table says what differs. And on older browsers without `window.navigation`, `layerBrowser` fails cleanly with `NavigationUnsupported` so a server-rendered app\'s ordinary `<a>` links and `<form method="post">` keep working as full pages. A browser-only (`spa`) app cannot start there, and its generated entry asks the reader to update the browser.',
        list: [
          "**Cancellation you can see**: Stop or another click gives the pending navigation up at once; the loads it started end after the grace period unless something reads them again.",
          '**Scroll containers, not just `window`**: Mark any scrollable sidebar or pane with `data-router-scroll="sidebar"` and Adeptus saves and restores its scroll offset per history entry, cleaning up automatically when an entry is disposed.',
          "**Deliberate focus management**: Mark your page's primary heading with `data-router-focus` (and `tabindex=\"-1\"`) so keyboard and screen-reader focus lands there after a navigation. Without a mark, the outlet itself takes the focus. A field the reader focused in a layout keeps it, and search-param updates leave the focus alone. A hidden live region announces each new screen's title.",
          "**History-scoped snapshots**: Routes with `persist: true` store eligible query data directly on the Navigation API's history entry state, partitioned by the current `Session` identity.",
        ],
      },
      {
        id: "browser-support",
        subsection: true,
        title: "Browser support and navigationMode",
        body: '`navigationMode` in the `start` or `WebRouter.platform` options picks the commit mode: `"auto"` (the default) uses `native` where the browser has a precommit handler and `emulated` elsewhere; `"emulated"` forces the emulation, which is useful to test Safari\'s behavior in Chromium; `"native"` asks for native and still falls back to emulated where the browser lacks it.\n\nThe emulated mode cancels the browser\'s `navigate` event, loads with the URL where it was, then repeats the navigation to commit. Two things differ: the browser has no navigation under way while the data loads, so its Stop button stops nothing (Escape cancels the pending navigation instead); and the cancelled first navigation fires the window\'s `navigateerror` with an `AbortError`, which is expected and not a failure of your app.',
        table: {
          headers: ["Browser", "What happens"],
          rows: [
            [
              "Chromium 141+ (Chrome, Edge)",
              "`native`: the browser holds the navigation; Stop and the tab spinner follow it.",
            ],
            [
              "Safari 26.2+ and other engines with the Navigation API but no precommit",
              "`emulated`: same screens and policies; Escape stops a pending navigation.",
            ],
            [
              "Browsers without the Navigation API",
              "`start` fails with `NavigationUnsupported`. In `app`, `static` and `cloudflare` projects the server HTML stays usable: links and native form posts load full documents. A `spa` project has no server HTML, so show a message from the failed `start`.",
            ],
          ],
        },
        file: "src/entry.client.ts · force the emulation",
        code: `import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, { root: "#view", hydrate: true, navigationMode: "emulated" })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "in-memory-driver",
        title: "In-memory driver",
        body: "You don't need a browser, or even `happy-dom`, to run an Adeptus router. `makeMemory` and `layerMemory` from `@adeptus/core/navigation` implement the exact same `Navigation` service entirely in memory.\n\nIt mints unique `EntryId`s on push and replace, clones entry state with `structuredClone` (catching non-serializable bugs in tests just like a real browser), runs the same `FiberHandle` superseding interruption when a second navigation overtakes the first, and exposes `entries()`, `index()`, `url()`, `state()`, and `setState()` for direct assertions.",
        file: "test/navigation.test.ts",
        code: `import { Effect, Layer, Schema } from "effect"
import { expect, test } from "vite-plus/test"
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

test("navigates in memory", async () => {
  const program = Effect.gen(function* () {
    const router = yield* Projects
    yield* router.navigate("/projects/atlas?tab=notes")
    const current = (yield* router.state).screen
    expect(current._tag).toBe("Ready")
    expect(current.href).toBe("/projects/atlas?tab=notes")
  })

  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Projects.layer.pipe(
          Layer.provide(Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)),
        ),
      ),
    ),
  )
})`,
        callout: {
          kind: "tip",
          body: "Pair `layerMemory` with Effect's `TestClock` to test `staleTime` expiration, slow `Effect.delay` resources, superseding clicks, and optimistic rollbacks deterministically in milliseconds, with zero flaky timers.\n\nFor an app made with `App.define` or `WebRouter.define`, `Testing.router(app)` from `@adeptus/core/testing` sets all of this up: the history in memory, the store, the session and the renderer. See [Testing](/docs/testing#test-navigation).",
        },
      },
      {
        id: "embedded-and-multi-router",
        title: "Beyond full-page browser apps",
        body: 'Because `layerMemory` never touches `window.location` or browser history, you can also run a full Adeptus app inside environments where the browser address bar isn\'t yours to own, such as an embedded widget inside a host page, a split-pane inspector, an Electron/Tauri window, or a server-side `ServerRouter.handler` request.\n\nPass `navigation: "memory"` (with an initial URL) to `WebRouter.platform` or `start` when you want a DOM-mounted Adeptus app driven by in-memory history instead of `window.navigation`.',
      },
    ],
  },
]
