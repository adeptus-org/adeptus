import type { Article } from "./article-model"

export const routing: ReadonlyArray<Article> = [
  {
    slug: "routes",
    project: "project-editor",
    title: "Pages and URLs",
    summary: "Build a project detail page and an editor that share a layout, with bookmarkable URLs for every tab.",
    group: "Routing",
    sections: [
      {
        id: "declare-pages",
        title: "Two ways to declare a page",
        body: "Adeptus has two authoring APIs over the same router. Use `Page.define` and `App.define` from `@adeptus/core/web`: a page declares its URL, data, actions and view together, and these guides, the starters and the examples use them. Under them sit `Route.define`, `Route.tree` and `WebRouter.define`, which declare a route apart from its view. Reach for those only when the route must exist without its view, and keep one style per app. [Route trees and WebRouter](/docs/route-tree) covers them.",
        table: {
          headers: ["You need", "Use"],
          rows: [
            ["A page with its URL, data, actions and view", "`Page.define`, gathered by `App.define({ pages })`"],
            [
              "A layout that stays mounted across child pages",
              "`App.layout({ path, pages, view })`, with `ui.outlet()` where the child draws",
            ],
            [
              "Routes that tests, a server or another renderer import without the templates, or one tree shared by several apps",
              "`Route.define` and `Route.tree`, drawn by `WebRouter.define` with `Page.template`",
            ],
          ],
        },
      },
      {
        id: "decode-the-url",
        title: "Decode path and search parameters",
        body: 'Start from a fresh copy of the [Quick start](/docs/quick-start) app. This guide and the next five turn it into a project editor. Keep the starter’s Vite config.\n\nIn a URL like `/projects/atlas?tab=notes`, the path tells us which project to open and the query string picks the active tab. `params` and `search` list the fields of each, and `Page.define` checks that every `:segment` of `path` has a field. Describing `tab` with `Schema.Literals` lets TypeScript know the only valid values are `"overview"` and `"notes"`, while leaving it optional so `/projects/atlas` defaults to the overview. The view reads `page.search.tab` directly: because the active tab lives in the URL instead of component state, reloading the page or pressing Back restores the tab you were looking at.',
        file: "src/project.ts",
        code: `import { Effect, Schema } from "effect"
import { Page } from "@adeptus/core/web"

export const params = { id: Schema.String }
export const search = {
  tab: Schema.optional(Schema.Literals(["overview", "notes"])),
}

export const project = Page.define({
  path: "/projects/:id",
  params,
  search,
  load: ({ params }) => Effect.succeed({ title: params.id }),
  view: (page, { el }) =>
    el("section", {},
      el("h1", {}, page.data.title),
      el("p", {}, page.search.tab === "notes" ? "Notes" : "Overview"),
    ),
})`,
      },
      {
        id: "nest-pages",
        title: "Add a page under the same address",
        body: "The editor lives at `/projects/:id/edit`. It reuses the same `params` fields, so the two pages decode `:id` the same way and a layout can group them in [Navigation](/docs/navigation). For now, the editor is a placeholder heading. You'll turn it into a real form in [Actions and forms](/docs/actions).",
        file: "src/editor.ts",
        code: `import { Page } from "@adeptus/core/web"
import { params } from "./project"

export const edit = Page.define({
  path: "/projects/:id/edit",
  params,
  view: (page, { el }) => el("h1", {}, "Edit " + page.params.id),
})`,
      },
      {
        id: "guard-a-route",
        title: "Redirect before loading",
        body: "Sometimes a page shouldn't render at all, like `/` sending visitors straight to the `atlas` project. A `guard` runs before any loader starts, receives the decoded `params`, `search`, and full `url`, and can return `Route.redirect` (which sends an HTTP 302 on the server).\n\nGuards can also read services from the app or parent layouts. They always run *before* Adeptus constructs or reuses the page's own `provides` layer. Replace `src/app.ts`: `App.define` gathers the pages into the app that the generated entries load.",
        file: "src/app.ts",
        code: `import { Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { edit } from "./editor"
import { project } from "./project"

export const home = Page.define({
  path: "/",
  guard: () => Route.redirect(project, { id: "atlas" }),
  view: (_, { el }) => el("p", {}, "Opening…"),
})

export const app = App.define({ pages: [home, project, edit] })`,
      },
      {
        id: "build-a-link",
        title: "Build and check a URL",
        body: "Inside a view, `page.href(project, { id })` builds a typed link. Elsewhere, use `app.href` when you know the arguments are valid. If you're encoding untrusted input that might fail schema checks, use `app.tree.hrefResult` to inspect the outcome or `app.tree.link` inside an Effect. Going the other way, `app.tree.match` checks any URL in isolation without running guards or loaders. Try `?tab=typo` to see `Invalid`, or `/other` to see `NotFound`.\n\nIf you want to verify this right away, temporarily add `import './links'` to `src/app.ts` and check the browser console. Next, head to [Navigation](/docs/navigation) to share a layout between the two pages.",
        file: "src/links.ts · optional check",
        check: "compile",
        code: `import { Effect } from "effect"
import { app } from "./app"
import { edit } from "./editor"
import { project } from "./project"

const notes = app.href(project, { id: "atlas" }, {
  search: { tab: "notes" },
})
// /projects/atlas?tab=notes
const editor = app.href(edit, { id: "atlas" })
// /projects/atlas/edit

const match = await Effect.runPromise(
  app.tree.match(new URL(notes, "https://example.org")),
)
console.log(editor, match._tag) // /projects/atlas/edit Matched`,
      },
      {
        id: "route-options",
        title: "Page options reference",
        body: "A static page needs only `path` and `view`. Each page's ID is its path pattern: `/projects/:id` for the detail page and `/projects/:id/edit` for the editor, and a layout's is `layout:` followed by its path. [DevTools](/docs/devtools) and the router's journal name pages by these IDs.",
        table: {
          headers: ["Option", "What it does"],
          rows: [
            ["`path`", "The page's address. Each `:segment` needs a field in `params`."],
            ["`params`", "Schema fields for dynamic path segments like `:id`."],
            [
              "`search`",
              "Schema fields for URL query string parameters. A repeated parameter decodes its first value.",
            ],
            [
              "`view`",
              "Draws the page once its data is here: written in place, or a `Page.lazy` module loaded beside the data.",
            ],
            [
              "`guard`",
              "Runs before `provides` and loaders, on the server and in the browser; use it for access checks or `Route.redirect`.",
            ],
            [
              "`provides`",
              "Effect Layer (or per-params factory) shared with this page and, for a layout, its children.",
            ],
            [
              "`query`",
              "Essential page data from a reusable query: `({ params, search, url }) => Route.query(Query, args)`. Its schemas make it server-renderable.",
            ],
            [
              "`load`",
              "Use `load: read` or `load: { run: read, ... }` for an Effect loader. Both receive `params`, `search`, `url`, `signal`, `cache`, `respond` and `formData`.",
            ],
            [
              "`ssr`",
              "Queries and pages without a loader render on the server by default. For an Effect loader, use `ssr: true` and `load.success`. Set `ssr: false` on a page or layout to defer the matched branch to the browser.",
            ],
            [
              "`load.error`",
              "For SSR, cover every typed failure of `load` except redirects. A `query` supplies its own success and error schemas.",
            ],
            [
              "`load.key`",
              "A `load`'s cache key from `{ params, search, url }`. Default: the page ID, pathname and search string. See [cache keys](/docs/cache#cache-keys).",
            ],
            ["`load.tags`", "`Query.tag` groups a `load`'s entry belongs to, from `{ params, search, data }`."],
            [
              "`load.staleTime` and `load.freshness`",
              "How long a `load`'s answer stays fresh (30 seconds by default), or `freshness: \"http\"` to follow the response's `Cache-Control`.",
            ],
            [
              "`resources`",
              "Secondary queries that stream independently without holding up the first paint. `delivery` chooses how the first read happens.",
            ],
            ["`actions`", "Named form intents with input validation, optimistic updates, and cache invalidation."],
            [
              "`commit`",
              '`"when-ready"` (default) waits for essential data before changing the URL; `"immediate"` switches right away.',
            ],
            [
              "`onLoadError`",
              '`"origin"` (default) keeps the user on the current page; `"destination"` shows the error at the target URL; a function chooses per error.',
            ],
            [
              "`head` and `screens`",
              "The document's title and meta tags for `Ready` or `Failed`, and this page's own `loading` and `error` screens.",
            ],
            [
              "`persist`",
              "Saves eligible query snapshots in the browser history entry so reload and Back/Forward paint at once and refresh behind.",
            ],
          ],
        },
        callout: {
          kind: "tip",
          body: "Every `:segment` in a page's `path` is checked against its `params` by TypeScript. If you rename a path parameter and forget to update the fields, `tsc --noEmit` catches it before the code ever runs.",
        },
      },
    ],
  },
  {
    slug: "navigation",
    project: "project-editor",
    title: "Navigation",
    summary:
      "Share a layout between pages, keep it mounted across child pages, and control when the address bar updates.",
    group: "Routing",
    sections: [
      {
        id: "follow-a-link",
        title: "Navigate between child pages",
        body: "Continuing from [Pages and URLs](/docs/routes), let's build the shared layout. `App.layout` takes the pages under its `path` and draws the active one where its view calls `ui.outlet()`. The outlet is an element of its own, `<div data-router-outlet>` (`ui.outlet(\"main\")` picks another tag), with the page inside it, so when the layout is a grid or a flex row, style `[data-router-outlet]` as the item rather than the page's root. The detail page shares the layout's address, so it is the layout's index. Render regular `<a>` tags with `page.href` so that middle-click, copy link, and open-in-new-tab all work just like the web expects. Adeptus keeps this layout mounted as long as the project `id` stays the same.",
        file: "src/layout.ts",
        code: `import { App } from "@adeptus/core/web"
import { edit } from "./editor"
import { params, project } from "./project"

export const shell = App.layout({
  path: "/projects/:id",
  params,
  pages: [project, edit],
  view: (page, ui) => {
    const { id } = page.params
    return ui.el("section", {},
      ui.el("nav", { "aria-label": "Project" },
        ui.el("a", { href: page.href(project, { id }) }, "Overview"),
        " · ",
        ui.el("a", {
          href: page.href(project, { id }, { search: { tab: "notes" } }),
          "data-router-link": "notes",
        }, "Notes"),
        " · ",
        ui.el("a", { href: page.href(edit, { id }) }, "Edit"),
      ),
      ui.outlet(),
    )
  },
})`,
      },
      {
        id: "connect-the-pages",
        subsection: true,
        title: "Register the layout",
        body: "Replace `src/app.ts` and keep `vite.config.ts` as it is. The app lists the layout in place of the two pages it now holds; a layout's children must sit under its path and reuse its `params`. Open `/`, click **Notes**, then **Edit**, then hit Back: you should land right back on `/projects/atlas?tab=notes`.",
        file: "src/app.ts",
        code: `import { Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { shell } from "./layout"
import { project } from "./project"

export const home = Page.define({
  path: "/",
  guard: () => Route.redirect(project, { id: "atlas" }),
  view: (_, { el }) => el("p", {}, "Opening…"),
})

export const app = App.define({ pages: [home, shell] })`,
      },
      {
        id: "choose-when-to-commit",
        title: "Choose when the address changes",
        body: "By default, Adeptus uses `commit: \"when-ready\"`: when you click a link, the current page stays visible and interactive until the destination's guards, essential data and view code are ready, then the URL and the screen change together. If a page has a meaningful loading state, set `commit: \"immediate\"` on it to move the URL right away and draw the page's `loading` screen (or the app's) until its data arrives. Shared layouts stay mounted while that loading screen shows, and an immediate page's failures always show at the destination.\n\nAn `immediate` page still waits when waiting is cheaper than a loading screen: when the store already holds its data (a return visit, a [prefetch](/docs/navigation#prefetch)). **Back, Forward and reload are never held and never show a loading screen**: the browser has already moved the URL when the router hears them, so the previous screen stays until the destination is ready, and a failure is shown at the destination. Pages with `persist: true` draw what the history entry kept and refresh behind it. See [Errors and loading](/docs/errors) for both screens.",
        table: {
          headers: ["Navigation", "What the reader sees"],
          rows: [
            [
              "Link or `navigate` to a `when-ready` route",
              "The origin stays; the link gets `data-navigation`; URL and screen change together.",
            ],
            [
              "Link or `navigate` to an `immediate` route",
              "The URL moves and the loading screen shows, unless the data is already in the store.",
            ],
            [
              "Back, Forward, reload",
              "The URL has moved; the previous screen stays until the destination is ready. Never a loading screen.",
            ],
            [
              "First document load",
              "The server's HTML. Without server rendering, the app's loading screen until the first screen is ready.",
            ],
            [
              "`location.assign`, `location.reload`, or `navigation.navigate` with no `info`",
              "Left to the browser: a new document from the server. The app starts again.",
            ],
            [
              "A `#fragment` of the page on display",
              "Left to the browser: no load, no new screen, the browser scrolls.",
            ],
          ],
        },
      },
      {
        id: "show-feedback",
        subsection: true,
        title: "Show feedback on the link",
        body: 'During a `when-ready` navigation, Adeptus marks the element that started it with `data-navigation`: `"pending"` once the load takes longer than `pendingAfter` (100 ms by default, an option of `start` and `WebRouter.layer`), then `"committing"` while the ready screen is drawn, and `"failed"` when the load fails and the error stays at the origin. Fast navigations finish without flashing the attribute. A stable `data-router-link` tells apart two links to the same URL for `tools.linkState(href, listener, { key })` in a browser ref. Drop these rules into your stylesheet to give users subtle, immediate feedback:',
        file: "CSS",
        code: `a[data-navigation="pending"] {
  cursor: progress;
  text-decoration-style: dotted;
}

a[data-navigation="failed"] {
  text-decoration: underline wavy;
}`,
      },
      {
        id: "progress-bar",
        subsection: true,
        title: "Show one progress indicator for the page",
        body: '`RouterStatus.navigation` is `Idle`, or `Pending` with the destination `href` and a `phase` of `"loading"` or `"committing"`. A component that follows it can draw a page-wide bar. Draw it in a layout so it stays mounted. `status.link(href)` gives one link\'s state (`Idle`, `Loading` or `Failed`), and `status.page` the page on display.',
        file: "src/progress.ts",
        code: `import { Match } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"

export const Progress = Page.component({
  uses: { status: RouterStatus },
  follows: ({ status }) => ({ navigation: status.navigation }),
}, (_, __, ui, { navigation }) =>
  ui.el("div", {
    class: "progress",
    role: "progressbar",
    "aria-label": "Loading page",
    ...Match.valueTags(navigation, {
      Idle: () => ({ hidden: true }),
      Pending: ({ phase }) => ({ "data-phase": phase }),
    }),
  }))`,
      },
      {
        id: "prefetch",
        title: "Warm a destination before the click",
        body: 'A prefetch runs the destination\'s guards and fills the store with its layouts\' and page\'s data and view code, without drawing anything or moving the history. The click that follows finds its data ready (and an `immediate` route skips its loading screen). Mark a link with `data-router-prefetch="intent"` to warm it when the pointer rests on it or it takes the focus, or `"viewport"` once it is on screen; `"none"` opts a link out. `prefetch` in the `start` or `WebRouter.layer` options sets the default for every link (`"none"` unless you say). From code, `router.preload(href)` does the same.\n\nA prefetch that nobody follows is given up: its load goes on for a short grace period, which a click joins, then ends and aborts its `signal`. A destination outside the app, unmatched, or whose guard refuses or redirects is left alone. Keep prefetching to reads that are cheap and safe to repeat.',
        file: "src/layout.ts · a link that warms its page",
        code: `ui.el("a", { href: page.href(edit, { id }), "data-router-prefetch": "intent" }, "Edit")`,
      },
      {
        id: "navigate-from-code",
        title: "Navigate from code",
        body: 'Inside a component, use the `Navigator` service: return `nav.go(href)`, `nav.go(href, { history: "replace" })`, `nav.back` or `nav.forward` from an event handler. Outside the app, create `src/entry.client.ts`, restart Vite, and hold onto the handle returned by `start`.\n\nTo load a document from the server on purpose, as after a sign-in or a new release, call `location.assign(href)` or `location.reload()`: the router leaves both to the browser. To read only the page\'s data again, keep the document and refresh its query with `refresh(args)`.\n\n`navigate` resolves with `Committed` once the destination\'s screen is committed, or `DocumentLoad` when the address is not the app\'s and the browser loads it as a document. It rejects with `NavigationAborted` when a newer navigation or Stop replaces it, `InvalidHref` for an address it cannot read, or the load\'s error when it fails at the origin. A destination committed with its error screen (`onLoadError: "destination"`) resolves too: read `router.state` to see what is on screen. `history` is `"auto"` by default: a new entry, or the current one replaced when the address is the one on display. Pass `"push"` or `"replace"` to choose. In Effect code, `router.navigate` is interruptible: interrupting it (a timeout, a fiber that ends) gives the navigation up while it is being decided, as Stop does.',
        file: "src/entry.client.ts · optional custom entry",
        code: `import { start } from "@adeptus/core/web"
import { app } from "./app"
import { project } from "./project"

const running = await start(app, { root: "#view", hydrate: true })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())

export function openNotes(id: string) {
  const href = app.href(project, { id }, { search: { tab: "notes" } })
  return running.navigate(href, { history: "replace" })
}`,
      },
      {
        id: "history-entries",
        subsection: true,
        title: "Keep filters out of the Back history",
        body: 'A link or a `method="get"` form marked `data-router-history="replace"` (on itself or its form) replaces the current entry instead of adding one, so Back does not walk through every filter the reader tried. A `#fragment` link of the page on display is the browser\'s: it scrolls without a new screen, and Back and Forward between fragments of one page are left to the browser too.',
        file: "src/project.ts · a filter that replaces the entry",
        code: `import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Filter = Page.component(
  {
    name: "Filter",
    state: () => ({
      query: Input.local({ id: "project-query" }),
      filter: Button.local({ id: "project-filter", type: "submit" }),
    }),
  },
  (_: {}, __, ui) => {
    const { query, filter } = ui.state.value
    return ui.el("form", { method: "get", "data-router-history": "replace" },
      query.render({}, () =>
        Input.Root(ui, query, { attrs: { name: "q", "aria-label": "Search projects" } })),
      filter.render({}, () => Button.Root(ui, filter, {}, "Filter")),
    )
  },
)`,
      },
      {
        id: "unsaved-changes",
        subsection: true,
        title: "Keep unsaved changes",
        body: '`router.block(blocker)`, or the `block` of `Navigator` in a component or a ref, refuses the navigations the blocker says to for as long as its scope lasts. It is asked synchronously, before anything of a navigation runs: `Navigate` with its `url`, `kind` and `document` (true for an address outside the app), or `Unload` when the browser leaves the page by itself (the tab closes, an address is typed), where only the browser\'s own prompt can ask. A refused link, form, Back or Forward leaves the URL and the screen as they are, and a refused `navigate` rejects with `NavigationAborted` whose `reason` is `"blocked"`. Fragments, actions, guard redirects and the navigation a saved action leads to are never asked. Browsers let a page cancel Back and Forward only between entries of its own document, some only after the reader interacted with the page. The handle `start` returns has `block(blocker)` too, which gives back the function that lets it go.',
        file: "src/notes.ts · a form that asks before its edits are left",
        check: "compile",
        code: `import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Textarea } from "@adeptus/ui/input"

const edited = (form: HTMLFormElement) =>
  Array.from(form.elements).some((field) =>
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      && field.value !== field.defaultValue)

const keepEdits = Page.ref<HTMLFormElement>()((form) =>
  Effect.gen(function*() {
    const nav = yield* Navigator
    yield* nav.block((attempt) =>
      edited(form) && (attempt._tag === "Unload" || !window.confirm("Leave without saving your changes?")))
  }))

const Body = Page.component(
  { name: "Body", state: () => ({ body: Textarea.local({ id: "note-body" }) }) },
  (_: {}, __, ui) => {
    const { body } = ui.state.value
    return body.render({}, () =>
      Textarea.Root(ui, body, { attrs: { name: "body", "aria-label": "Note" } }))
  },
)

export const note = Page.define({
  path: "/notes/new",
  view: (_, ui) => ui.el("form", { method: "post", ref: keepEdits() }, Body(ui, {})),
})`,
      },
      {
        id: "focus-and-announcements",
        subsection: true,
        title: "Move the focus and announce the page",
        body: 'After a navigation draws a new screen, the router focuses the first element marked `data-router-focus` (give it `tabindex: "-1"`), or the outlet when nothing is marked. It leaves the focus alone on the first screen, when only the search changes in place, and when the reader put the focus on something that stays, such as a field of a layout. Pass `focus: () => element` to `start` to choose another target. A visually hidden live region announces the new page\'s title, a navigation still pending after `pendingAfter`, and a navigation that failed at its origin.',
      },
      {
        id: "redirects",
        title: "Redirect from a guard or a load",
        body: "A `guard` returns `Route.redirect(page, params)` or `Route.redirect(href)`. On the server, the document answers `302` with `Location` and the destination is not rendered. In the browser, a redirect during a link click goes on to the target without leaving an entry for the guarded address; after Back, a reload or the first screen (where the URL already moved) it replaces the entry. A navigation follows at most five redirects in a row, and a redirect to the address it started from fails at once, both as `RedirectLoop`. After a form action, redirect with the [action's `redirect` setting](/docs/auth#redirect-after-saving) instead.",
      },
    ],
  },
  {
    slug: "data-loading",
    project: "project-editor",
    title: "Data loading",
    summary: "Load the project title up front, stream its notes independently, and reuse typed queries across routes.",
    group: "Data and forms",
    sections: [
      {
        id: "define-a-query",
        title: "Define a read and its failure",
        body: 'Let\'s give the project app from [Navigation](/docs/navigation) a small in-memory store. A query is uniquely identified by its name plus its encoded arguments, so any route that asks for `ProjectById` with `{ id: "atlas" }` shares the same definition. Modeling `MissingProject` as a `TaggedError` lets your views distinguish a missing record from an unexpected crash. (Because `titles` is a plain `Map` in the browser, it resets on reload.)',
        file: "src/queries.ts",
        code: `import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"

export const Project = Schema.Struct({ id: Schema.String, title: Schema.String })
export class MissingProject extends Schema.TaggedError<MissingProject>()(
  "MissingProject", { id: Schema.String },
) {}

export const titles = new Map([["atlas", "Atlas"], ["luna", "Luna"]])

export const ProjectById = Query.define("projects/ById", {
  args: { id: Schema.String },
  success: Project,
  error: MissingProject,
  staleTime: "1 minute",
  fetch: ({ id }) => Effect.fromNullishOr(titles.get(id)).pipe(
    Effect.map((title) => ({ id, title })),
    Effect.mapError(() => new MissingProject({ id })),
  ),
})`,
      },
      {
        id: "defer-a-resource",
        subsection: true,
        title: "Give slow data its own query",
        body: "Not every piece of data deserves to block the page. Append a second query with a 1-second delay to simulate a slower notes service. Putting it in `resources` lets the project heading render immediately while notes handle their own loading and error states.",
        file: "src/queries.ts · append",
        code: `export const Notes = Query.define("projects/Notes", {
  args: { id: Schema.String },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
  fetch: ({ id }) => Effect.succeed(["First note for " + id]).pipe(
    Effect.delay("1 second"),
  ),
})`,
      },
      {
        id: "load-the-page",
        title: "Select the data for a page",
        body: 'Replace `project` in `src/project.ts` (you can drop the unused `Effect` import while keeping `params` and `search`). Here `query` picks the primary read and `resources` kicks off `Notes` in parallel. Even when the user opens Overview, notes start warming up in the background so switching to the Notes tab feels instant. In a flex or grid layout, [style the wrapper that `ui.stream` draws](/docs/server-rendering#stream-a-resource) around the notes list. Reach for `load` instead of `query` only when you need a plain Effect with raw request signals, cache headers, or form data. `onLoadError: "destination"` shows a missing project at its own address, as [Errors and loading](/docs/errors#choose-placement) explains.',
        file: "src/project.ts · replace project",
        code: `import { Route } from "@adeptus/core"
import { Notes, ProjectById } from "./queries"

export const project = Page.define({
  path: "/projects/:id",
  params,
  search,
  query: ({ params }) => Route.query(ProjectById, params),
  resources: ({ data }) => ({
    notes: Route.query(Notes, { id: data.id }),
  }),
  onLoadError: "destination",
  view: (page, ui) =>
    ui.el("section", {},
      ui.el("h1", {}, page.data.title),
      page.search.tab === "notes"
        ? ui.stream(page.resources.notes, {
            loading: () => ui.el("p", { role: "status" }, "Loading notes…"),
            ready: (notes) => ui.el("ul", {},
              ...notes.map((note) => ui.el("li", {}, note))),
            error: () => ui.el("p", { role: "alert" }, "Notes unavailable"),
          })
        : ui.el("p", {}, "Overview"),
    ),
})`,
      },
      {
        id: "render-the-resource",
        subsection: true,
        title: "Render the resource",
        body: "The view draws `page.resources.notes` with `ui.stream`. Open `/projects/atlas?tab=notes` directly. The heading appears right away and a script replaces the loading message with the note a second later. Without JavaScript, the loading message stays visible. Keep the project header and editor outside `ui.stream` so they work even if the notes fail or the browser cannot apply the patch.",
      },
      {
        id: "compose-queries",
        title: "Read one query inside another",
        body: "One query can call another via `.get()`, and Adeptus tracks the dependency graph automatically:\n\nWhen `ProjectLabel` yields `ProjectById.get({ id })`, the store records that edge, so invalidating `ProjectById` automatically expires `ProjectLabel`. Better yet, if the child returns `no-store`, `no-store` propagates upward; if the child expires in 10 seconds, the parent's freshness clamps to 10 seconds; and if the child's version changes mid-flight, Adeptus detects the skew and retries cleanly.",
        file: "src/queries.ts · optional addition",
        code: `export const ProjectLabel = Query.define("projects/Label", {
  args: { id: Schema.String },
  success: Schema.String,
  error: MissingProject,
  fetch: ({ id }) => ProjectById.get({ id }).pipe(
    Effect.map(({ title }) => title + " (" + id + ")"),
    Effect.catchTag("InvalidQueryArgs", Effect.die),
  ),
})`,
      },
      {
        id: "browser-query-endpoint",
        title: "Move the read to a service",
        body: "When your data lives on a backend, switch from `Query.define` to `Query.Service` so the server and browser share one typed contract with different implementations. The [Effect HTTP guide](/docs/http) walks through exposing a `Query.endpoint` for browser navigations while calling your data layer directly during SSR. Make sure the schema only includes fields the browser is allowed to see.",
        table: {
          headers: ["Question", "Answer"],
          rows: [
            [
              "Implementation",
              "`Query.define`: one `fetch` that runs wherever the query is read. `Query.Service`: a contract; each side supplies a fetcher through the service class, for example `Title.toLayer(...)`.",
            ],
            [
              "Browser reads",
              "`Query.define`: runs its `fetch` in the browser. `Query.Service`: the browser layer, usually `endpoint.fetch` over HTTP.",
            ],
            [
              "Can be an endpoint",
              "Only a `Query.Service`, or a `Query.define` that declares `Query.TransportError` in its errors.",
            ],
            [
              "Freshness when omitted",
              'Both: `staleTime` when given, else `freshness: "http"` from the response the fetcher reports with `respond`, else stale at once.',
            ],
            ["`placeholder`", "Both accept a `placeholder` drawn while the first answer loads."],
          ],
        },
        callout: {
          kind: "warning",
          body: "`Effect.timeout` around `.get()` ends the fetch only when no other reader shares it. When other readers wait for the same entry, the fetch goes on for them, and because a `Query.define` fetch borrows the services of the read that started it, that read waits for the fetch before returning. A `Query.Service` fetch runs on its Layer's services, so its readers leave at once. For a hard limit, put the timeout inside the fetcher and declare it in the error schema.",
        },
      },
    ],
  },
  {
    slug: "cache",
    project: "project-editor",
    title: "Caching and invalidation",
    summary:
      "Decide which reads stick around across visits, how stale data behaves, and how a write refreshes only what changed.",
    group: "Data and forms",
    sections: [
      {
        id: "enable-reuse",
        title: "Keep answers in memory",
        body: "Every browser mount shares in-flight reads and keeps eligible answers in its own memory cache. Open **Notes**, wait for the note to appear, click **Edit**, and come back within 20 seconds. The fresh note appears without another fetch. Reloading the document starts a new cache. To fetch again on later navigations, pass `cache: Cache.none` from `@adeptus/core/cache` to `start`.",
        file: "src/entry.client.ts",
        code: `import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, { root: "#view", hydrate: true })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "set-freshness",
        title: "Choose what to show after expiry",
        body: 'Setting `staleTime` controls how long a cached answer counts as fresh on the next read. It never spins up a background polling timer. Once that window passes, the default `whenStale: "draw"` can show a still-usable cached value right away while refreshing in the background. If displaying an outdated answer would confuse the user (say, a payment status), set `whenStale: "wait"` so the router holds for a fresh response.\n\nA server-rendered page can expire before its script starts, on a slow connection or from a CDN. The router then keeps the server’s page on screen while it reads again, and starts the view from the new answer. Links work meanwhile; controls handled by the view respond once the read ends.',
        file: "src/queries.ts · options inside ProjectById",
        code: `staleTime: "1 minute",
whenStale: "wait",`,
      },
      {
        id: "http-freshness",
        subsection: true,
        title: "Use the response’s cache policy",
        body: 'A plain `load` defaults to 30 seconds of freshness. A query without `staleTime` defaults to `freshness: "http"`. Adeptus uses the response’s `Cache-Control` and `Age` headers to calculate freshness. Forward the supplied `signal` and `cache` to `fetch` and hand the response to `respond(response)`.\n\n`max-age=60` with `Age: 20` leaves 40 seconds of freshness; `stale-while-revalidate` controls the background refresh window; `must-revalidate` blocks stale draws; `no-cache` marks the entry immediately stale; and `no-store` prevents the answer from ever entering cache or history, even if a custom `staleTime` is set.',
      },
      {
        id: "invalidate-an-entry",
        title: "Invalidate by argument, query or tag",
        body: "After a save, omit `invalidates` to refresh the visible screen and the queries it reads through `.get()`. Overlapping reads can share a compatible fetch. With `Cache.none`, two sequential `.get()` calls fetch twice. A retaining cache can reuse a fresh success validated after the save. A failed fetch leaves the next read free to try again, including with `Effect.retry`. When a page and its resources bind the same `Route.query`, the router delivers one read to all those bindings.\n\nTo refresh a subset, name the queries or `Query.tag` groups that changed. Their dependents expire too. Visible entries reload now, others on the next visit. Returning `[]` skips additional invalidation. An optimistic change still refreshes its own key. Other routers sharing the store refresh only the affected entries they display.\n\nInside an Effect with access to the store, yield `ProjectById.invalidate({ id })` for one record or `ProjectById.invalidateAll` for every project. If a visible entry then fails to reload, the screen keeps the old data and `RouterStatus.refresh` is `Failed` with the query's `key` and `error`. Invalidate again to retry.\n\nFor events that can arrive faster than a read, such as a live feed, yield `ProjectById.refresh({ id })` or `ProjectById.refreshAll`. The read under way reaches the screen, then one more follows. Keep `invalidate` for writes: it rejects answers from before the save.",
        file: "src/queries.ts · optional list query",
        code: `export const lists = Query.tag("project-lists")
export const ProjectList = Query.define("projects/List", {
  success: Schema.Array(Project),
  tags: () => [lists],
  fetch: () => Effect.sync(() =>
    Array.from(titles, ([id, title]) => ({ id, title }))
  ),
})

// In an action where lists, ProjectById and Route are in scope:
// invalidates: ({ params }) => [Route.query(ProjectById, params), lists],`,
      },
      {
        id: "cache-keys",
        subsection: true,
        title: "Know what an entry is keyed by",
        body: 'A key identifies the data a read asks for. Reads of the same key can share work in flight when the running load meets both readers’ freshness requirements.\n\nA `Route.query` read is keyed by the query\'s name and its schema-encoded arguments, in canonical order, so every route asking `ProjectById` for `{ id: "atlas" }` shares it. A page\'s `load` is keyed by its route ID, pathname and search string; a layout\'s `load` by its route ID and the matched path prefix, so moving between its children or changing the search reuses it. The `#fragment` never counts. Give a `load` a `key` when the URL and the data vary independently, such as a `?tab=` that only changes presentation, and include every input that changes the data.\n\nA plain `Query.tag("lists")` is one group. A parameterized tag, `const projectTag = Query.tag("project", { id: Schema.String })`, makes one group per argument: `projectTag({ id: "atlas" })` is a group, and `projectTag.all` expires every entry tagged with any of them. Expiring a query also expires the queries that read it with `.get()`.',
      },
      {
        id: "choose-storage",
        title: "Choose a lifetime",
        body: "Pick whichever cache backend matches how long answers should survive. On the server, passing `cache: Cache.memory` to `ServerRouter.handler` scopes a fresh in-memory cache to each individual request so users never share data.",
        table: {
          headers: ["Storage", "Lifetime & Scope"],
          rows: [
            [
              "`Cache.none` (server default)",
              "Shares compatible reads in flight and tracks revisions without retaining values. Explicit history snapshots are separate.",
            ],
            [
              "`Cache.memory` (browser default)",
              "Lives for one browser mount or a single SSR request, and lets go of an entry nothing has read, shown or loaded for five minutes (`Cache.memoryWith({ idleTime })` sets that time). Active reads and reservations can keep dependency information alive.",
            ],
            ["`Cache.sessionStorage`", "Survives reloads inside the same browser tab."],
            [
              "`Cache.localStorage`",
              "Shares text across tabs on the same origin. Storage events help tabs drop old values. Simultaneous writes can still overwrite each other.",
            ],
            [
              "`Cache.atomic(Cache.indexedDB(name))`",
              "Shares a dedicated IndexedDB database across tabs. One transaction checks revisions and publishes the data and its dependencies together.",
            ],
            ["`Cache.storage(layer)`", "Uses an Effect `KeyValueStore` with best-effort coordination between writers."],
            [
              "`Cache.over(storage)`",
              "Keeps answers in a `CacheStorage` of your own: `get`, `set` and `remove` of text by key, and the keys another writer changed.",
            ],
          ],
        },
        callout: {
          kind: "warning",
          body: "Keep tokens, passwords, and private user fields out of query arguments and session identifiers: both can end up in URLs, hydration scripts, or browser storage.",
        },
      },
      {
        id: "shared-cache",
        subsection: true,
        title: "Coordinate writes across tabs",
        body: "If two tabs can update the same data, pass this layer to `start(app, { cache })`. Give the cache its own database. Opening it can fail with `CacheStorageError`. Each read checks the revisions it depends on, even when the other tab has never loaded the page. An open page refreshes on its next read.",
        file: "src/cache.ts",
        code: `import * as Cache from "@adeptus/core/cache"

export const cache = Cache.atomic(Cache.indexedDB("trail-cache"))`,
        note: "Use a text adapter for disposable data when a lost write is acceptable. With `localStorage`, `Cache.storage` or `Cache.over`, two writers can accept the same revision or a delayed write can overwrite newer bytes. See [storage adapters](/docs/extending#storage) for the transaction contract.",
      },
      {
        id: "history-and-session",
        subsection: true,
        title: "Restore history for the right session",
        body: "Adding `persist: true` to a page saves eligible query snapshots inside the browser's history entry so a reload or a traversal into a fresh document can show a matching snapshot while the router revalidates it. A plain `load` result is ineligible. If encoding, storage or decoding fails, the router loads the page normally. This also works with `Cache.none`. Only history restoration can read that snapshot. A `no-store` response rules out a snapshot even with `persist: true`. For apps with signed-in users, pass a public, opaque session ID that matches the server: whenever that ID changes, Adeptus rotates the store and drops snapshots from the previous account.",
        file: "src/entry.client.ts · session-aware variant",
        code: `import { Effect, SubscriptionRef } from "effect"
import { Session } from "@adeptus/core"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const identity = await Effect.runPromise(SubscriptionRef.make(""))
const running = await start(app, {
  root: "#view",
  hydrate: true,
  session: Session.fromRef(identity),
})
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())

export const changeAccount = (id: string) =>
  Effect.runPromise(SubscriptionRef.set(identity, id))`,
      },
    ],
  },
  {
    slug: "actions",
    project: "project-editor",
    prelude: [
      {
        file: "src/projects.server.ts",
        code: `import { Boolean as Bool, Context, Effect } from "effect"
import type { Project } from "./queries"
import { Refused } from "./rename"

type Write = (id: string, title: string) => Effect.Effect<typeof Project.Type, Refused>
export class Projects extends Context.Service<Projects, { readonly rename: Write }>()("app/Projects") {}
export const projectsFor = (_request: Request): Projects["Service"] => ({
  rename: (id, title) => Bool.match(title === "Reserved", {
    onTrue: () => Effect.fail(new Refused({ message: "Choose a different title." })),
    onFalse: () => Effect.succeed({ id, title }),
  }),
})
export const write = (request: Request, id: string, title: string) => projectsFor(request).rename(id, title)`,
      },
    ],
    title: "Actions and forms",
    summary:
      "Rename a project with a typed form, update the UI optimistically while saving, and roll back cleanly if the server says no.",
    group: "Data and forms",
    sections: [
      {
        id: "define-an-action",
        title: "Describe the form",
        body: 'Continuing with the queries from [Data loading](/docs/data-loading), define the form contract once: its input schema, success payload, and expected error. `Schema.Trim` removes surrounding spaces while decoding, and `.check(Schema.isNonEmpty({ message }))` refuses a blank title with that message before the writer ever runs. (`Schema.Trimmed` would refuse `"Atlas "` instead of trimming it.)\n\nThe browser and the server share this contract: the page posts the form with it, and the server decodes the input and encodes the answer with it. Leave [memory caching](/docs/cache#enable-reuse) turned on so you can watch the action invalidate and refresh the cached project.',
        file: "src/rename.ts",
        code: `import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { Project } from "./queries"

export class Refused extends Schema.TaggedError<Refused>()(
  "Refused", { message: Schema.String },
) {}

export const renameForm = FormAction.define({
  input: Schema.Struct({
    title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })),
  }),
  success: Project,
  error: Refused,
})`,
      },
      {
        id: "page-form",
        title: "Add the form to the editor",
        body: 'Replace `edit` in `src/editor.ts`. It loads the same `ProjectById` query as the detail page, and its `actions` hold the contract under the intent `rename`. `page.intent("rename")` gives the submit button `name="intent"` and that value; the name is checked against the page\'s actions. `TitleField` and `SaveTitle` draw the field and the button with `Input` and `Button` from `@adeptus/ui`: each keeps its control in its state, and `SaveTitle` passes the intent to the button through `attrs`. The input\'s `name` matches the schema field.',
        file: "src/editor.ts · replace edit",
        code: `import { Route } from "@adeptus/core"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import { ProjectById } from "./queries"
import { renameForm } from "./rename"

const TitleField = Page.component(
  { name: "TitleField", state: () => ({ field: Input.local({ id: "title" }) }) },
  ({ title }: { title: string }, _, ui) => {
    const { field } = ui.state.value
    return field.render({}, () =>
      Input.Root(ui, field, { attrs: { id: "title", name: "title", value: title, required: true } }))
  },
)

type Rename = { readonly name: "intent", readonly value: "rename" }

const SaveTitle = Page.component(
  { name: "SaveTitle", state: () => ({ save: Button.local({ id: "save-title", type: "submit" }) }) },
  ({ intent }: { intent: Rename }, _, ui) => {
    const { save } = ui.state.value
    return save.render({}, () => Button.Root(ui, save, { attrs: intent }, "Save title"))
  },
)

export const edit = Page.define({
  path: "/projects/:id/edit",
  params,
  query: ({ params }) => Route.query(ProjectById, params),
  actions: { rename: renameForm },
  view: (page, ui) =>
    ui.el("section", {},
      ui.el("h1", {}, page.data.title),
      ui.el("form", { method: "post" },
        ui.el("label", { for: "title" }, "Project title"),
        TitleField(ui, { title: page.data.title }),
        SaveTitle(ui, { intent: page.intent("rename") }),
      ),
    ),
})`,
      },
      {
        id: "action-writers",
        subsection: true,
        title: "Implement the write on the server",
        body: "In an app using `adeptus()`, default-export a group from any `src/**/*.actions.server.ts` file. The keys must match the page’s form contracts. Each handler receives the request, the page's decoded `params` and the decoded `input`. Here `write` authenticates the request, checks permission to change the project and returns an Effect with a `Project` or a `Refused` error (it refuses the title `Reserved`). Keep database access in a separate server module.\n\nVite discovers the group automatically. Only the default export of each module is read: a named export is not a binding. A form declared in a page's `actions` with no binding makes the generated server entry refuse to start with `InvalidDeclaration`, naming the page and intent, and a POST with an intent nobody binds answers 404. The app and Cloudflare starters run `adeptus sync` before TypeScript when you run `npm run typecheck`. For an existing project, include `src/.adeptus/*.ts` in your TypeScript config and run sync before type checking. Ignore the generated directory in Git.",
        file: "src/editor.actions.server.ts",
        code: `import { ServerActions } from "@adeptus/core/server"
import { edit } from "./editor"
import { write } from "./projects.server"

export default ServerActions.forPage(edit, {
  rename: ({ request, params, input }) => write(request, params.id, input.title),
})`,
      },
      {
        id: "action-services",
        subsection: true,
        title: "Provide request services",
        body: "If `write` requires an Effect service, export a Layer or a function that builds one for each request as `services`. Here `projectsFor` creates an authorized client for the current request. For interchangeable groups of writers, you can instead declare `const writers = ServerActions.service(edit)`, default-export `writers.bindings` from the action module and provide a handler object with `Layer.succeed(writers.Key, { rename })`.\n\nA custom `src/entry.server.ts` takes precedence. To reuse discovered groups there, import `{ actions }` from `./.adeptus/actions.server` and pass it to `createServerEntry`.",
        file: "src/app.server.ts",
        code: `import { Layer } from "effect"
import { Projects, projectsFor } from "./projects.server"

export const services = (request: Request) =>
  Layer.succeed(Projects, projectsFor(request))`,
      },
      {
        id: "action-failures",
        subsection: true,
        title: "Show what a failed submission refused",
        body: 'A submission that did not save is one of three: `Invalid` with `issues`, the fields the input schema refused (each with its path and message, such as `"Enter a title"`); `Refused` with the action\'s declared `error` (`Refused` here), typed; or `Failed` with a `message` when the request got no answer, a guard stopped it or the handler failed unexpectedly. `status.action(page, intent)` in a component, `status.form(renameForm)` in a component the page itself draws, and `tools.actionState` in a ref follow it. `Form.field(status, { name: "title", id: "title" })` gives the input `aria-invalid` and `aria-describedby` and the id of the element that shows the field\'s issues.\n\nWhen a native POST is invalid or refused, Adeptus renders the page again with the action status. The response defaults to `422`. A refusal can declare another `httpApiStatus`, such as `409`. A defect returns `500` without details. Use the status to show feedback and `input` to repopulate fields. Only values listed in the binding\'s `fields` return in `input`.\n\nIf the server cannot render the page, the **Check the form** fallback shows the listed fields with their values and issues, counts other validation issues without echoing those values, and offers a Submit button to retry.\n\n**Without JavaScript**, keep the form and its feedback in the initial HTML. Read required data with the page\'s `query` or server-rendered `load`. If you put the form inside the `ready` branch of `ui.stream`, the browser can receive the correct status and still show only `loading`. [How streamed patches work](/docs/server-rendering#seo).',
      },
      {
        id: "form-files",
        subsection: true,
        title: "Read files and repeated fields",
        body: "An input schema decodes the first value of each field. For uploads and repeated fields (`<select multiple>`, several checkboxes with one name), read the raw `FormData`: a server handler receives it as `formData` next to `input`, and a page's `load` receives it during a submission. A submission larger than 1 MiB answers `413` before it is parsed. Raise the limit with `options = { maxFormBytes }` exported from `src/app.server.ts`, or `maxFormBytes` in `createServerEntry`, for the forms that upload files, and check each file's size and type yourself.",
        file: "src/upload.ts · reading every value",
        check: "compile",
        code: `export const tags = (form: FormData) => form.getAll("tag").filter((value) => typeof value === "string")
export const files = (form: FormData) => form.getAll("photo").filter((value) => value instanceof File)`,
      },
      {
        id: "action-timing",
        subsection: true,
        title: "Follow one submission",
        body: 'With `@adeptus/devtools` and `@adeptus/ui` installed, set `adeptus({ devtools: { actions: true } })` in Vite and restart the local dev server. Submit the form with JavaScript enabled. In Timeline, select the action marked Server and choose Isolate chain to follow the write through the refresh and DOM update. Inside a handler, wrap a database effect in `ServerActions.measure("database", effect)` to see its duration.\n\nOnly enhanced forms on the private loopback Vite dev server receive phase names and timings. Elsewhere `ServerActions.measure` records nothing: production, preview, Workers and custom hosts omit the timings. Keep DevTools on a trusted machine with test data. Other inspector views can show application state.',
      },
      {
        id: "track-the-button",
        title: "Show status for the save",
        body: "Replace `SaveTitle` in `src/editor.ts` with one that follows the form. `status.form(renameForm)` from `RouterStatus` follows the latest run, on the page shown, of the action declared with that contract, so a component the editor draws can follow it without naming the editor. The button stays disabled while the save is pending (`focusableWhenDisabled` keeps it in the tab order, so it keeps the focus), and the `output` says how it ended: a write that did not save is `Invalid` (the fields its schema refused), `Refused` (the action's own error) or `Failed`, which gives you a message. To tell apart two buttons that submit the same intent, a ref can follow one of them with `tools.submitState(button, listener)` instead.",
        file: "src/editor.ts · replace SaveTitle",
        code: `import { Match } from "effect"
import { RouterStatus } from "@adeptus/core/web"

const SaveTitle = Page.component(
  {
    name: "SaveTitle",
    state: () => ({
      save: Button.local({ id: "save-title", type: "submit", focusableWhenDisabled: true }),
    }),
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.form(renameForm) }),
  },
  ({ intent }: { intent: Rename }, _, ui, { action }) => {
    const { save } = ui.state.value
    return ui.el("p", {},
      save.render({ disabled: action._tag === "Pending" }, () =>
        Button.Root(ui, save, { attrs: intent }, "Save title")),
      ui.el("output", { "aria-live": "polite" }, Match.valueTags(action, {
        Idle: () => "",
        Pending: () => "Saving…",
        Succeeded: () => "Saved",
        Invalid: ({ issues }) => issues.map((issue) => issue.message).join(" "),
        Refused: () => "The change was refused.",
        Failed: ({ message }) => message,
      })),
    )
  },
)`,
      },
      {
        id: "attach-an-action",
        title: "Show the change before the server answers",
        body: "Replace `edit` in `src/editor.ts` once more. The callback form `actions: ({ action }) => ({ ... })` builds the action in the browser: spreading `renameForm` keeps its schemas and its `run`, which posts the form to the server. Both `optimistic` and `head` infer `data` from the page's `query`. While the save is in flight, `optimistic` updates the heading immediately. If the server refuses (try submitting `Reserved`), Adeptus rolls it back automatically. On success, `invalidates` refreshes just the edited project; if you omit `invalidates`, the router reloads the whole screen.\n\nVisit `/projects/atlas/edit`, save a new title, then try `Reserved` to watch the heading update optimistically and roll back when refused. Keep intent names unique along a layout-to-page branch.",
        file: "src/editor.ts · replace edit",
        code: `export const edit = Page.define({
  path: "/projects/:id/edit",
  params,
  query: ({ params }) => Route.query(ProjectById, params),
  actions: ({ action }) => ({
    rename: action({
      ...renameForm,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      invalidates: ({ params }) => [Route.query(ProjectById, params)],
    }),
  }),
  head: (page) => (page._tag === "Ready" ? { title: page.data.title } : {}),
  view: (page, ui) =>
    ui.el("section", {},
      ui.el("h1", {}, page.data.title),
      ui.el("form", { method: "post" },
        ui.el("label", { for: "title" }, "Project title"),
        TitleField(ui, { title: page.data.title }),
        SaveTitle(ui, { intent: page.intent("rename") }),
      ),
    ),
})`,
      },
      {
        id: "bind-native-post",
        title: "Bind the same contract on the server",
        body: "`ServerActions.forPage` only sees contracts declared directly in a page's `actions`. Now that `rename` is built by `action(...)`, bind the spread contract by name with `ServerActions.bind` instead. Replace `src/editor.actions.server.ts`: the same handler answers the enhanced submission and a native POST with JavaScript off, and `fields` lists the inputs a refused native form may show again.\n\nA `run` you write yourself in `action({ ... })` stays in the browser: its change disappears on reload, and a native POST of that intent finds no handler. Keep the contract's `run` for anything that must reach the server. This tutorial's `ProjectById` reads an in-memory map in whichever process runs it, so the refreshed title only shows the server's write once the read moves to the server too: see [Effect HTTP](/docs/http) for a query the browser reads over an endpoint.",
        file: "src/editor.actions.server.ts",
        code: `import { ServerActions } from "@adeptus/core/server"
import { edit } from "./editor"
import { write } from "./projects.server"
import { renameForm } from "./rename"

export default [
  ServerActions.bind(edit, "rename", renameForm,
    ({ request, params, input }) => write(request, params.id, input.title),
    { fields: ["title"] },
  ),
]`,
      },
      {
        id: "call-from-code",
        subsection: true,
        title: "Run the same action from code",
        body: "You can also invoke an intent programmatically through the handle returned by `start` (handy for command palettes or keyboard shortcuts). Pass the page, intent name, target URL, and raw form fields; `status.form(renameForm)` follows these runs too, while a ref's `tools.submitState(button, listener)` follows only the submissions its button made.",
        file: "src/entry.client.ts · after start",
        code: `import { edit } from "./editor"

export const renameAtlas = (title: string) =>
  running.act(edit, "rename", app.href(edit, { id: "atlas" }), { title })`,
      },
      {
        id: "verify-native-post",
        subsection: true,
        title: "Verify both submission paths",
        body: "Every server action handler enforces CSRF `sameOrigin` checks (`Origin`, `Sec-Fetch-Site`, `Referer`) and runs page guards before decoding input. Test the server-rendered form with JavaScript turned off: a valid native POST redirects with HTTP `303`, while invalid input returns an editable `422` form echoing *only* the public `fields` you explicitly allow-listed (never secrets).\n\nWith JavaScript enabled, optimistic updates are layered over the displayed screen per `RunId` without mutating the underlying store, so if two writes run concurrently and one fails, *only* the failed write rolls back while the other stays intact. For a complete server example with request-scoped services, inspect `examples/playground/src/entry.server.ts`.",
      },
    ],
  },
  {
    slug: "errors",
    project: "project-editor",
    title: "Errors and loading",
    summary:
      "Show progress right where people are looking, and handle bad URLs, missing records, and failed requests cleanly.",
    group: "Data and forms",
    sections: [
      {
        id: "choose-placement",
        title: "Decide where a failure belongs",
        body: 'When a `when-ready` navigation fails before committing, the default `onLoadError: "origin"` leaves the user on the page they clicked from. This works well for transient network errors. Here the query declares only `MissingProject`, so use `"destination"` to make the error page shareable. For several error types, pass a function that [matches the error tag](/docs/screen-first#commit-and-error-policies). In `Page.define`, annotate its parameter with the loader\'s error type.',
        file: "src/project.ts · alternative page option",
        code: `onLoadError: "destination",`,
      },
      {
        id: "fallback-screens",
        title: "Handle loading and unknown paths",
        body: "Let's add app-wide fallback screens to the project editor from [Actions and forms](/docs/actions). The `loading` screen shows up when a destination needs data or lazy code and has nothing usable to paint yet, while `notFound` catches any URL outside the route tree that reaches your app. (Make sure your host also forwards unknown paths to your app if you want Adeptus to render the 404.)",
        file: "src/screens.ts",
        code: `import { Match } from "effect"
import { Page, type ErrorViewProps } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import type { MissingProject } from "./queries"

export const loading = Page.screen((_, { el }) =>
  el("p", { role: "status" }, "Opening project…")
)

export const notFound = Page.screen((_, { el }) =>
  el("section", {},
    el("h1", {}, "Page not found"),
    el("a", { href: "/" }, "Open Atlas"),
  )
)`,
      },
      {
        id: "retry",
        subsection: true,
        title: "Offer a retry when it can help",
        body: "Typed loader errors arrive wrapped in `LoadFailed` (with your original error on `error.error`), while bad URLs fail earlier as `InvalidRouteParams` or `InvalidSearch`. Always give the reader a way back to a known page, and use `ui.option(retry, ...)` to draw a `Button` from `@adeptus/ui` (in a small component that holds it) whenever the router can safely re-run the failed load.\n\nThe error view also takes the place of a page that is on screen and can no longer be drawn: its view throws on new data, or one of its components throws when a ref it follows changes. It arrives as a `LoadDefect`. To lose only one part of the page, wrap what that part draws in `Result.try` inside its own component and return a fallback.",
        file: "src/screens.ts · append",
        code: `const TryAgain = Page.component(
  { name: "TryAgain", state: () => ({ button: Button.local({ id: "try-again" }) }) },
  ({ again }: { again: () => void }, _, ui) => {
    const { button } = ui.state.value
    return button.render({}, () =>
      Button.Root(ui, button, { attrs: { on: { click: again } } }, "Try again"))
  },
)

export const error = Page.screen<ErrorViewProps<MissingProject>>(
  ({ error, retry }, ui) => {
    const message = Match.value(error).pipe(
      Match.tag("InvalidSearch", "InvalidRouteParams", () => "Check the project address."),
      Match.when({ _tag: "LoadFailed", error: { _tag: "MissingProject" } },
        ({ error }) => "Project " + error.id + " was not found."),
      Match.orElse(() => "Could not open this project."),
    )

    return ui.el("section", {},
      ui.el("h1", { role: "alert" }, message),
      ui.el("a", { href: "/" }, "Open Atlas"),
      ui.option(retry, (again) => TryAgain(ui, { again })),
    )
  }
)`,
      },
      {
        id: "register-screens",
        subsection: true,
        title: "Connect the screens to the app",
        body: "Import the three screens in `src/app.ts` and pass them to `App.define` under `screens`. Individual pages can still override `loading` or `error` in their own `screens`, though a lazy view module that fails to download always falls back to the app-wide error screen since the page's own code never loaded.",
        file: "src/app.ts · replace app",
        code: `import { loading, notFound, error } from "./screens"

export const app = App.define({
  pages: [home, shell],
  screens: { loading, notFound, error },
})`,
      },
      {
        id: "exercise-states",
        title: "Check each state independently",
        body: 'Verify every path while the app is running: visit `/other` for `notFound`, `/projects/atlas?tab=typo` for invalid search params, and `/projects/gone` for a missing record. Want to see the loading screen? Add `Effect.delay("1 second")` to `ProjectById` and reload with an empty cache. Keep secondary failures inside their `ui.stream` error branch, and form failures right beside the form.',
      },
    ],
  },
]

/** The lower-level authoring API, for the apps that need routes apart from their views. */
export const routeTree: Article = {
  slug: "route-tree",
  title: "Route trees and WebRouter",
  summary:
    "The authoring API under Page.define and App.define: declare routes apart from their views with Route.define and Route.tree, then draw them with WebRouter.define.",
  group: "Routing",
  sections: [
    {
      id: "when-to-use",
      title: "When to declare routes on their own",
      body: "`Page.define` builds a route descriptor and its view together, and `App.define` builds the route tree and the view table from the pages. `Route.define`, `Route.tree` and `WebRouter.define` are those same parts, written by hand. Use them only when the route contract must exist without its view: a routes module that tests, a server or another renderer import without the templates, or one route tree shared by several apps. Keep one style per app. `start`, `ServerRouter.handler` and `Router.make({ routes: app.tree })` accept the result of either.",
      table: {
        headers: ["Concern", "Page.define and App.define · Route.define and WebRouter.define"],
        rows: [
          ["Where the URL lives", "`path` on the page · `path` on the `Route.tree` entry, relative to its parent"],
          ["Path and search schemas", "`params` and `search` fields · `params` and `search` as `Schema.Struct`"],
          [
            "Shared layout",
            "`App.layout({ path, pages, view })` and `ui.outlet()` · a `layout` entry with `index` and `children`, and an element marked `data-router-outlet`",
          ],
          ["Views", "`view` on each page · `Page.template(route, draw)` in `pages`, keyed by route ID"],
          ["Typed links", "`page.href(page, …)` and `app.href` · `page.href(route, …)` and `tree.href`"],
        ],
      },
    },
    {
      id: "define-routes",
      title: "Define the routes and their tree",
      body: "Here is the project editor from [Pages and URLs](/docs/routes) with its routes in a module of their own. Every route and layout gets a unique `id`: give one, or the tree derives it from the full path pattern (`/projects/:id`, `layout:/projects/:id`, `/projects/:id/edit`). Each nested route declares the path parameters it expects, so TypeScript checks them against the full URL. `tree.match` reads a URL without running guards or loaders, and `tree.href`, `tree.hrefResult` and `tree.link` build one.",
      file: "src/routes.ts",
      code: `import { Effect, Schema } from "effect"
import { Route } from "@adeptus/core"

const params = Schema.Struct({ id: Schema.String })

export const project = Route.define({
  id: "project",
  params,
  search: Schema.Struct({
    tab: Schema.optional(Schema.Literals(["overview", "notes"])),
  }),
  load: ({ params }) => Effect.succeed({ title: params.id }),
})
export const edit = Route.define({ id: "edit", params })
export const shell = Route.define({ id: "shell", params })
export const home = Route.define({
  id: "home",
  guard: () => Route.redirect(project, { id: "atlas" }),
})

export const tree = Route.tree([
  { path: "/", route: home },
  {
    path: "/projects/:id",
    layout: shell,
    index: project,
    children: [{ path: "edit", route: edit }],
  },
])`,
    },
    {
      id: "register-views",
      title: "Draw each route",
      body: "`Router.Service` names the tree as an Effect service: `yield* Projects` gives app code the router's `Navigator` (its state, `navigate`, `act`, `block` and store), and its renderer's and host's faces are keys of their own, `Projects.Drawing` and `Projects.FirstScreen`. `WebRouter.define` takes it and one entry in `pages` for every route ID in the tree (including layouts and redirect routes), with its `views` and optional `head`. App-wide `screens` sit beside `pages`. The generated entries accept the result as they accept `App.define`'s.",
      file: "src/app.ts",
      code: `import { Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { edit, home, project, shell, tree } from "./routes"

class Projects extends Router.Service<Projects>()("app/Projects", tree) {}

const layout = Page.template(shell, (page, ui) => {
  const { id } = page.params
  return ui.el("section", {},
    ui.el("nav", { "aria-label": "Project" },
      ui.el("a", { href: page.href(project, { id }) }, "Overview"),
      " · ",
      ui.el("a", { href: page.href(edit, { id }) }, "Edit"),
    ),
    ui.el("div", { "data-router-outlet": "" }),
  )
})

export const app = WebRouter.define({
  router: Projects,
  pages: {
    home: { views: {
      ready: Page.template(home, (_, { el }) => el("p", {}, "Opening…")),
    } },
    shell: { views: { ready: layout } },
    project: { views: {
      ready: Page.template(project, (page, { el }) => el("h1", {}, page.data.title)),
    } },
    edit: { views: {
      ready: Page.template(edit, (page, { el }) => el("h1", {}, "Edit " + page.params.id)),
    } },
  },
})`,
    },
  ],
}
