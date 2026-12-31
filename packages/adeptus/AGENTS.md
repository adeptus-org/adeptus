# @adeptus/core

This guide matches the installed version. The task skills next to it go deeper, each with compiled examples:

- `skills/adeptus-core/SKILL.md`: pages, routes, queries, links, navigation policy and components.
- `skills/adeptus-routing/SKILL.md`: typed destinations, history and navigation policy.
- `skills/adeptus-data/SKILL.md`: loaders, caching and refresh.
- `skills/adeptus-interactions/SKILL.md`: UI state, browser integration and cleanup.
- `skills/adeptus-fullstack/SKILL.md`: server rendering, server services, form actions and HTTP queries.
- `skills/adeptus-verify/SKILL.md`: Vitest navigation tests and the DevTools MCP of a running app.

## Start a website from a brief

Read [the core skill](skills/adeptus-core/SKILL.md) first. For a direct npm install, [the first-site guide](skills/adeptus-core/references/first-site.md) includes the Vite setup, a minimal application and a browser check. Use the project’s existing design and delivery requirements. Read the specialized skills when their features are needed.

## Branch with Effect

- Prefer `Match` over `if` chains and nested ternaries. Keep a plain `if` for a simple guard. For a tagged union, use `Match.valueTags` with one handler per tag, as in [form feedback](skills/adeptus-fullstack/references/actions.md#show-the-actions-progress).
- For multiple conditions, start with `Match.value(input)` or `Match.type<T>()` for a reusable function. Pipe through `Match.tag` or `Match.when` and finish with `Match.exhaustive`. Use `Match.orElse` only when the remaining cases share a fallback.
- Use `Option.match` for absence and `Result.match` for success or failure. This project uses Effect 4, where `Result` replaces `Either`.
- To choose between two Effects, use `Boolean.match` on the boolean and return or yield the selected Effect. When the condition is itself an Effect that yields a boolean, `Effect.when(work, condition)` gives `Some(value)` if the work succeeds or `None` if skipped.
- Inspect a completed computation with `Exit.match`. Its failure handler receives a `Cause`: use `Cause.findErrorOption` for a typed error and `Cause.hasInterruptsOnly` for cancellation. Do not assume every failure contains a typed error.

## Choose controls before drawing the view

Draw every control with `@adeptus/ui`: buttons, inputs, textareas, selects, checkboxes, dialogs, disclosures, menus and the rest of its exports. Never draw a raw `button`, `input` (except `type: "hidden"`), `select`, `textarea`, `dialog`, `details`, `progress` or `meter` with `ui.el`. Read the installed UI package's `AGENTS.md` and `skills/adeptus-ui/SKILL.md`. Import `@adeptus/ui/layer.css` once in the app stylesheet. Use `ui.el` only for semantic structure, anchors, forms and elements the package does not cover. If the project needs controls and lacks `@adeptus/ui`, install it in `dependencies` at the exact version of `@adeptus/core`.

The view describes all of the DOM. Never build, query, patch or wire elements imperatively: no `document.querySelector`, `createElement`, `append`/`replaceChildren`, `setAttribute`, `textContent =`, `innerHTML`, `classList`, `style` or `dataset` writes, and no `addEventListener` for clicks, keys, pointers, input or scroll on an element. For what `on` cannot hear, add the listener in a `Page.ref` with its signal, `{ signal }`: an event of the window, the document or `visualViewport`, one in the capture phase, or a passive `wheel` or touch event. Keep the value in `Page.component` state or a `SubscriptionRef` service, hear events through `on` in `ui.el` attrs or the control's callbacks, and derive `class`, `style`, `aria-*` and `data-*` from that state. A `Page.ref` may read its element (`focus()`, measurements, observers, `element.animate`) and own a non-DOM object such as a canvas context or a map; it never writes DOM the view could draw.

## Choose how to declare pages

Start with `Page.define` and `App.define` from `@adeptus/core/web` in `src/app.ts`. A page declares its URL, data, actions and view together, and the `adeptus()` Vite plugin generates the HTML shell, the browser entry and the server entry from it. Use `App.layout({ path, pages, view })` and render the active child with `ui.outlet()`.

Use `Route.define`, `Route.tree` and `Router.Service` from `@adeptus/core` with `WebRouter.define` and `Page.template` only when the route contract must exist without its view: a routes module that tests, a server or another renderer import without the templates, or one route tree shared by several apps. Keep one style per app. `start`, `ServerRouter.handler` and `Router.make({ routes: app.tree })` accept the result of either.

1. Describe the destination screen before splitting it into components.
2. Put identity in path params and shareable controls in `search`. Decode both with Effect Schema.
3. `Query.define` describes a reusable read. `Route.query` selects its arguments.
4. Load the primary data once. Use `load: read` for a client Effect or `ssr: true` and `load: { run: read, success, error }` for an SSR loader. Put `key`, `tags`, `staleTime` and `freshness` inside `load`. Queries supply their own contract and render by default. `ssr: false` on any page or layout defers the branch to the browser. Stream slower reads as `resources`.
5. Allocate branch services in `provides` for the lifetime of their owner.
6. Decide what stays visible during navigation with `commit` and `onLoadError`.
7. The view draws loaded data. `Page.component` owns local interactions. For shared client state or a persistent browser widget, read [the ownership guide](skills/adeptus-core/references/shared-state.md).
8. `Testing.router` and `TestClock` drive the same navigation in Vitest; `Testing.server` answers its requests.

`ui.stream(resource, branches, attrs)` draws each branch inside `<div data-router-region>`. In flex and grid layouts, style that wrapper through `attrs`. See [the scrolling panel example](skills/adeptus-fullstack/references/queries-and-streaming.md#scroll-inside-a-panel).

## Stop before translating a React or Next.js pattern

| Avoid                                             | Use instead                                                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| fetch on component mount                          | A page `load`, `query` or `resources`                                                                                                                |
| Shareable tab or filter in `ui.state`             | A `search` schema and typed links                                                                                                                    |
| Mock `window.history` or happy-dom for navigation | `Testing.router` and `TestClock`                                                                                                                     |
| A spinner component for each page                 | `"when-ready"` with a styled `data-navigation` and one `Progress` bar, or `commit: "immediate"` with `screens.loading`                               |
| Mutate the store for instant feedback             | `action({ ...form, optimistic })` with the form bound by `ServerActions.bind`                                                                        |
| `querySelector` plus `addEventListener` on render | `on` handlers in `ui.el` attrs and state the view draws, or the `@adeptus/ui` control's callbacks                                                    |
| A hand-styled `<button>` or `<dialog>`            | `Button`, `Dialog` and the other `@adeptus/ui` controls                                                                                              |
| Write streamed data into the DOM from a ref       | [A service with `SubscriptionRef`, given with `provides` and drawn by components that follow it](skills/adeptus-fullstack/references/live-events.md) |
| Browser service in a loader                       | `Page.ref` for an element-bound widget, a page service for a live feed                                                                               |

## Public imports

- `@adeptus/core`: Route, Router, Query, Session, FormAction, Replay
- `@adeptus/core/navigation`: layerBrowser, layerMemory
- `@adeptus/core/web`: App, Page, Form, WebRouter, Motion, Navigator, RouterStatus, PublicConfig, start
- `@adeptus/core/server`: createServerEntry, createFetchHandler, ServerRouter (`handler`, and `routes` for Effect's HttpRouter), CurrentRequest, DocumentShell, ServerActions, ResponseHeaders, KeptDocuments, signedCookieSession, SignedSession
- `@adeptus/core/testing`: Testing (`router` over a history in memory, `server` in process)
- `@adeptus/core/advanced`: Renderer, Store and the other ports for adapters and hand-built routers. `@adeptus/core/cache`: use `Cache.atomic(Cache.indexedDB(name))` for concurrent tabs. Text adapters (`Cache.over`, `Cache.storage`, Web Storage) coordinate writers on a best-effort basis. For custom hydration use `store.reserve` inside `Effect.scoped` before the request. Use `store.mutations` to observe rejection or atomic storage errors.
- `@adeptus/core/node`: serve, dispatch, requestOf, send. `@adeptus/core/worker`: createWorker
- `@adeptus/core/server/http`: queryRoute for an Effect HTTP server. Export native Effect routes from `src/app.server.ts`. Combine them with `Layer.mergeAll`. Use `HttpApiSchema.StreamSse` for [live events](skills/adeptus-fullstack/references/live-events.md).
- `@adeptus/core/vite`: adeptus, routerPlugin
- `@adeptus/core/lint`: the lint rules for the practices in this guide, and `recommended`, which turns them all on. If `vite.config.ts` does not name it in `lint.jsPlugins`, propose adding it as the README shows under “Enforce the practices with lint”. Fix an `adeptus-app` error with what its message names. Ask before turning a rule off for a file.
- `effect`: Effect, Schema, Layer, Context, SubscriptionRef. `effect/testing`: TestClock

## Read a project by URL

Mark the heading that should receive focus after a navigation with `data-router-focus`. Give it `tabindex: -1` so it can take focus.

Use one `head` callback for both states. Match before reading `data` (`Ready` only) or `error` (`Failed` only, `LoadError<E>`). Both states expose `params`, `search`, `url`, `href` and `under`. Return `{}` from `Failed` to keep the generic failure title. For a fixed title in both states, use `head: () => ({ title: "Projects" })`. To set the title or `<html>` attributes from a service, such as a theme, give `head: { uses, follows, compute: (page, services, now) => ({ htmlAttributes }) }`.

```ts
import { Effect, Match, Schema } from "effect"
import { Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"

const Project = Query.define("app/Project", {
  args: { id: Schema.String },
  success: Schema.String,
  fetch: ({ id }) => Effect.succeed("Project " + id),
})
const project = Page.define({
  path: "/projects/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Project, params),
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data }),
      Failed: () => ({}),
    }),
  view: (page, { el }) => el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
})
const home = Page.define({
  path: "/",
  view: (page, { el }) => el("a", { href: page.href(project, { id: "atlas" }) }, "Atlas"),
})
export const app = App.define({ pages: [home, project] })
```

## Decide what stays visible during a navigation

With the default `commit: "when-ready"`, the current screen stays interactive while the next page loads. The URL and the view change together once the data is ready. The link that started the navigation carries `data-navigation="pending"` after a short delay, then `"committing"`, or `"failed"` if the load fails.

**`"when-ready"` shows nothing by itself. A page that loads data isn't finished until a tap shows that it worked.** If you replace the starter's CSS, keep these rules and adapt their look:

```css
/* A press shows at once. After it, the 120 ms delay holds the look until the router marks the link at 100 ms. */
a,
button {
  transition: opacity 150ms ease 120ms;
}
:is(a, button):active:not(:disabled, [aria-disabled="true"]),
:is(a, button):is([data-navigation="pending"], [data-navigation="committing"], [aria-busy="true"]) {
  opacity: 0.6;
  transition: none;
}
[data-navigation="pending"],
[data-navigation="committing"],
[aria-busy="true"] {
  cursor: progress;
}
a[data-navigation="failed"]::after {
  content: " (could not open, try again)";
  font-size: 0.875em;
}

/* One line at the top, for every navigation that takes longer than 100 ms. */
.progress {
  position: fixed;
  z-index: 100;
  inset: env(safe-area-inset-top) 0 auto;
  height: 3px;
  overflow: hidden;
  pointer-events: none;
  animation: progress-in 150ms ease 100ms both;
}
.progress::after {
  content: "";
  display: block;
  width: 40%;
  height: 100%;
  background: currentColor;
  animation: progress-move 1.1s ease-in-out infinite;
}
@keyframes progress-in {
  from {
    opacity: 0;
  }
}
@keyframes progress-move {
  from {
    translate: -100%;
  }
  to {
    translate: 250%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .progress::after {
    width: 100%;
    animation: none;
  }
}

/* What says that a navigation failed, unless the link that started it already does. */
.failure {
  position: fixed;
  z-index: 100;
  inset: auto 0 env(safe-area-inset-bottom);
  margin: 0;
  padding: 0.75rem 1rem;
  color: #fff;
  background: #a12a1b;
  text-align: center;
  pointer-events: none;
}
body:has(a[data-navigation="failed"]) .failure {
  display: none;
}
```

Safari on iPhone skips `:active` on a quick tap and shows its own tap highlight instead. Keep that highlight: do not set `-webkit-tap-highlight-color: transparent`.

`Navigator`, Back and Forward mark no link. Draw `Progress` and `Failure` once in the root layout. For page motion, give `Page.define` its `transitions`:

```ts
import { Match } from "effect"
import { App, Motion, Page, RouterStatus } from "@adeptus/core/web"

const Progress = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ navigation: status.navigation }) },
  (_, __, ui, { navigation }) =>
    ui.el("div", {
      class: "progress",
      "aria-hidden": "true",
      ...Match.valueTags(navigation, { Idle: () => ({ hidden: true }), Pending: () => ({}) }),
    }),
)
const Failure = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ failure: status.failure }) },
  (_, __, ui, { failure }) =>
    ui.el("p", { class: "failure", hidden: failure._tag === "Idle" }, "That page could not be opened. Try again."),
)
const home = Page.define({
  path: "/",
  transitions: { enter: Motion.fadeIn({ duration: 160 }) },
  view: (_, { el }) => el("h1", {}, "Home"),
})
const shell = App.layout({
  path: "/",
  pages: [home],
  view: (_, ui) => ui.el("div", {}, Progress(ui, {}), Failure(ui, {}), ui.outlet()),
})
export const app = App.define({ pages: [shell] })
```

Before you finish, delay a load by 800 ms and tap every kind of link, button and menu item that opens a page. Each must change visibly before the data arrives. With DevTools on, the console and the `vp dev` terminal warn of a load that shows nothing.

`onLoadError` decides where a failed `"when-ready"` load is shown. `"origin"` (the default) keeps the current screen and marks the link failed. `"destination"` moves to the new URL and shows its error screen. A function chooses per error. In `Page.define`, annotate its parameter with the loader's error type when the loader reads `params`. With `commit: "immediate"`, the URL changes at once and `screens.loading` shows until the data arrives. Its failures always show at the destination.

```ts
import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

class Closed extends Schema.TaggedError<Closed>()("Closed", { trail: Schema.String }) {
  get message() {
    return this.trail + " is closed"
  }
}
const loadTrail = Effect.fn("loadTrail")(function* (name: string) {
  if (name === "Dapa") return yield* new Closed({ trail: name })
  return "Notes for " + name
})
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => loadTrail(params.name),
  onLoadError: (error: Closed) => (error.trail === "Dapa" ? "destination" : "origin"),
  screens: { error: (_, ui) => ui.el("h1", { tabindex: -1, "data-router-focus": "" }, "This trail is closed") },
  view: (page, { el }) => el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
})
const report = Page.define({
  path: "/report",
  load: () => Effect.as(Effect.sleep("2 seconds"), "Ready"),
  commit: "immediate",
  screens: { loading: (_, ui) => ui.el("p", { role: "status" }, "Preparing the report…") },
  view: (page, { el }) => el("h1", {}, page.data),
})
export const app = App.define({ pages: [trail, report] })
```

A declared error says its own HTTP status. A query's `error`, a route's `load.error` and a form's `error` answer the server-rendered document, the query endpoint and the action alike with the `httpApiStatus` annotation of the member the value is, or 422 without one. A failure the schema does not declare, or a defect, is a 500. Annotate a class through its third argument or any schema with `.annotate({ httpApiStatus })`: the key Effect's `HttpApiSchema.status` and `HttpApiError` classes set. A status outside 400 to 599 throws `InvalidDeclaration` where the schema is declared. When the status depends on a field of one class, give the union one member per status, refined with `Schema.makeFilter`: the first member a value is says its status. `options.status` in `src/app.server.ts` still overrides a document's, except the 500 of a view that threw while the server drew it: that document is blank unless the browser can draw the screen, and it is sent `private, no-store`, so keep code that needs the browser in a `Page.ref` or an event handler.

```ts
import { Schema } from "effect"
import { Query } from "@adeptus/core"

class IssueNotFound extends Schema.TaggedError<IssueNotFound>()(
  "IssueNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 },
) {}
class Upstream extends Schema.TaggedError<Upstream>()("Upstream", { timedOut: Schema.Boolean }) {}

export class IssueDetail extends Query.Service<IssueDetail>()("app/IssueDetail", {
  args: { id: Schema.String },
  success: Schema.Struct({ title: Schema.String }),
  // 404, 504 for a timeout, 502 for any other upstream failure, 422 for "locked".
  error: Schema.Union([
    IssueNotFound,
    Upstream.check(Schema.makeFilter((error) => error.timedOut)).annotate({ httpApiStatus: 504 }),
    Upstream.annotate({ httpApiStatus: 502 }),
    Schema.Literal("locked"),
  ]),
}) {}
```

`RouterStatus` exposes the same information to components: `status.link(href)` is `Idle`, `Loading` or `Failed`, `status.form(contract)` follows a `FormAction.define` contract's latest run on the page shown (what a component drawn by that same page uses, as naming the page there would make its type refer to itself), and `status.page` is the current page, and `status.navigation` is `Idle` or `Pending` with `href` and `phase` (`loading` or `committing`), for a page-wide progress bar. `status.failure` is `Idle`, or `Failed` with `href` and `error` after a navigation that failed at its origin, whatever started it, until the next one has passed its guards. `status.refresh` is `Idle`, or `Failed` with `failures` (each `key` and `error`) while the page or a layout still shows data that could not be loaded again behind it. The router does not retry: call the query's `invalidate` or `invalidateAll` again. From a live feed call `refresh` or `refreshAll` instead: they let a read under way reach the screen before reading once more, while `invalidate` rejects it, as a write needs. A resource says its failure in its own state instead. Warm a destination before it is followed with `data-router-prefetch="intent"` (or `"viewport"`) on a link, `prefetch: "intent"` in the `start`/`WebRouter.layer` options for every link, or `router.preload(href)` from code: it runs guards and fills the store without committing.

Keep unsaved changes with `router.block(blocker)`, or the `block` of `Navigator` in a component or a `Page.ref`: while its scope lasts, the blocker is asked synchronously about each navigation (`Navigate` with `url`, `kind` and `document`, or `Unload` when the tab closes) and refuses the ones it returns true for. A refused `router.navigate` fails with `NavigationAborted` whose `reason` is `"blocked"`. Fragments, actions, redirects and the navigation after a saved action are never asked. See the README's "Keep unsaved changes".

## Check what stays visible with Vitest

`Testing.router(app)` from `@adeptus/core/testing` runs the app's router over a history in memory, without a document, and returns once its first screen is decided. Give it `{ url }` to start elsewhere and `{ services }`, a Layer, for what the pages read. Fork the navigation, move the `TestClock`, and read `router.state`. `state.origin.phase` says how a `"when-ready"` navigation is doing at its origin.

```ts
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"

const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.as(Effect.sleep("1 second"), "Notes for " + params.name),
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [home, trail] })

// it.effect gives each test a Scope and a TestClock, and interrupts it when Vitest cancels it.
it.effect("keeps the trail list until the notes arrive", () =>
  Effect.gen(function* () {
    const router = yield* Testing.router(app)
    const task = yield* Effect.forkChild(router.navigate("/trails/Calima"))
    yield* TestClock.adjust("500 millis")
    expect((yield* router.state).screen.href).toBe("/")
    expect((yield* router.state).origin?.phase).toBe("pending")
    yield* TestClock.adjust("500 millis")
    yield* Fiber.join(task)
    expect((yield* router.state).screen.href).toBe("/trails/Calima")
  }),
)
```

`Testing.server(app, { services, actions })` answers requests in process as the built server entry does: `server.fetch(path)` for a document or a query endpoint (`queries`), `server.submit(path, intent, fields)` for a native form post (303 when it saves, 422 when it does not). `services` are built once, so a document reads what an action wrote; `requestLayer` is built for each request, like the `services` of `src/app.server.ts`. Both are scoped Effects: `it.effect` of `@effect/vitest` runs them as they are, and `it.layer(layer)` builds a service shared by every test of a block once.

## Trace requests in production

Adeptus runs its work in Effect spans: each document (`Adeptus.document`) and action (`Adeptus.action` and its stages), the router's loads, decisions and renders, and each step of the router's own work, each in a span named `Router.` followed by what it does (`load`, `decide`, `render`, `screen-prepare`, `screen-publish` and the others). Provide a tracer, such as an OpenTelemetry exporter, in the server entry's `appLayer` or the browser's layers to export them. They do not need DevTools or the journal: the journal only records events for DevTools and replay, so leave it off in production. `References.TracerEnabled` set to `false` turns the spans off.

## Share services across requests

`appLayer` belongs to one server entry. In Vite dev, the next request after a server reload can build a new `appLayer` while an open SSE response keeps the old one alive. For an exclusive resource such as a log directory, [use one owner outside the reloaded entry](skills/adeptus-fullstack/SKILL.md#own-exclusive-resources-across-server-reloads).

## Save a form on the server

For a form that works without JavaScript, render the form and its validation or refusal messages in the initial HTML. Load required data with the page's `query` or an SSR `load`. A late `ui.stream` patch needs JavaScript, so a form inside `ready` can stay hidden behind `loading` even after the server answers a native POST.

Put each `FormAction.define` contract in the page's `actions` object. Render submit buttons with `page.intent(name)`. Default-export `ServerActions.forPage(page, handlers)` from a `src/**/*.actions.server.ts` module. The plugin discovers these modules. Provide their dependencies from `src/app.server.ts`: `appLayer` is built once per server entry (pools, clients), and `services`, a Layer or a function of the `Request`, is built for each request over it. Run `adeptus sync` before `tsc --noEmit` and include `src/.adeptus/*.ts` in `tsconfig.json`: it also checks that the browser entry provides every service its pages read. The starter's `npm run typecheck` already does both. An action that did not save is `Invalid` with `issues` (the fields the input schema refused), `Refused` with its declared `error`, typed, or `Failed` with a `message` (no answer, a guard, a defect); spread `Form.field(action, { name, id }).control` on an input for `aria-invalid` and `aria-describedby`. Without JavaScript the server draws the posted page again with that status, which the page keeps once hydrated, and a 422 (or, for a refusal, its error's `httpApiStatus`); its `input` holds only the fields the binding lists in `fields`. Set cookies and headers from an action through `ResponseHeaders`, and keep a signed session with `signedCookieSession`.

For text fields use `Schema.Trim.check(Schema.isNonEmpty({ message }))`: `Schema.Trim` removes surrounding spaces while decoding, so `"Atlas "` arrives as `"Atlas"` and a blank value is `Invalid` with that message. `Schema.Trimmed` only accepts values that are already trimmed, so it refuses `"Atlas "`.

The redirect after a successful write is the third argument of `ServerActions.forPage`, for example `{ create: { redirect: result => app.href(detail, { id: result.id }) } }`. Omit it to revalidate in place.

## Show an optimistic change and keep it on the server

The callback form `actions: ({ action }) => ({ ... })` builds client actions. **Their `run` executes in the browser.** A `run` of your own never reaches the server, so its change disappears on reload, and a native POST of that intent finds no handler. To save on the server, spread the `FormAction` contract into the action. Its `run` posts the form. Then bind the same contract with `ServerActions.bind`, because `ServerActions.forPage` only sees contracts declared directly in `actions`.

```ts
// src/app.ts
import { Effect, Match, Schema } from "effect"
import { FormAction, Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Fields = Page.component(
  {
    state: () => ({
      field: Input.local({ id: "edit-title" }),
      submit: Button.local({ id: "save-title", type: "submit" }),
    }),
  },
  (intent: { name: "intent"; value: "rename" }, _, ui) => {
    const { field, submit } = ui.state.value
    return ui.el(
      "div",
      {},
      field.render({}, () => Input.Root(ui, field, { attrs: { name: "title", "aria-label": "Title" } })),
      submit.render({}, () => Button.Root(ui, submit, { attrs: intent }, "Rename")),
    )
  },
)

export const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })) }),
  success: Schema.String,
  error: Schema.String,
})
const Project = Query.define("app/Project", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, title: Schema.String }),
  fetch: ({ id }) => Effect.succeed({ id, title: "Atlas" }),
})
export const editor = Page.define({
  path: "/projects/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Project, params),
  actions: ({ action }) => ({
    rename: action({ ...rename, optimistic: ({ data, input }) => ({ ...data, title: input.title }) }),
  }),
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data.title }),
      Failed: () => ({}),
    }),
  view: (page, ui) =>
    ui.el("form", { method: "post" }, ui.el("h1", {}, page.data.title), Fields(ui, page.intent("rename"))),
})
export const app = App.define({ pages: [editor] })
```

```ts
// src/editor.actions.server.ts
import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { editor, rename } from "./app"

export default [ServerActions.bind(editor, "rename", rename, ({ input }) => Effect.succeed(input.title))]
```

The optimistic data shows at once and is withdrawn if the server refuses. Omit `invalidates` to revalidate the screen and its nested reads. Name changed queries or tags to refresh only those and their dependents. `invalidates: () => []` skips additional invalidation; an optimistic change still reconciles its own key.

## Expose the same read to SSR and browser code

```ts
import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"
import { queryRoute } from "@adeptus/core/server/http"

export class Title extends Query.Service<Title>()("app/Title", {
  success: Schema.String,
  error: Schema.String,
}) {}

export const endpoint = Query.endpoint(Title, {
  path: "/_data/title",
  onTransportError: () => "Title unavailable",
})
export const server = Title.toLayer(() => Effect.succeed("Home"))
export const client = Title.toLayer(endpoint.fetch)
export const http = queryRoute(endpoint)
```

## Separate a route from its view

```ts
import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { Motion, Page, WebRouter } from "@adeptus/core/web"

const home = Route.define({
  id: "home",
  load: { success: Schema.String, run: () => Effect.succeed("Home") },
})
const tree = Route.tree([{ path: "/", route: home }])
class AppRouter extends Router.Service<AppRouter>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: AppRouter,
  pages: {
    home: {
      views: { ready: Page.template(home, (p, ui) => ui.el("h1", {}, p.data)) },
      enter: Motion.fadeIn({ duration: 200 }),
    },
  },
})
```

## Focus a heading on mount

Without props the ref receives `(element, tools, signal)`. With props it receives `(element, props, tools, signal)`. Keep application content in the view.

```ts
import { Effect } from "effect"
import { Page } from "@adeptus/core/web"

const focus = Page.ref<HTMLHeadingElement>()((node) => Effect.sync(() => node.focus()))

export const detail = Page.define({
  path: "/details",
  view: (_, ui) => ui.el("h1", { tabindex: -1, ref: focus() }, "Details"),
})
```
