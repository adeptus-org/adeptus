---
name: adeptus-core
description: Use when asked to build a website or application with Adeptus from a brief, design, reference or fresh npm install, or when adding or changing pages, layouts, routes, links, search parameters, data loading, shared client state, browser integrations or components in an Adeptus app, or when deciding what stays on screen while a navigation loads or fails (commit "when-ready" or "immediate", onLoadError). Covers Page.define with App.define and Route.define with WebRouter.define.
---

# Build a website with Adeptus

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces.

Follow [Effect branching](../../AGENTS.md#branch-with-effect) in views and handlers. Match tagged states with `Match.valueTags` instead of chaining `_tag` checks. Keep a plain `if` for a simple guard.

## Start from the request

For a website brief, a visual reference or a direct npm install, follow [the first-site guide](references/first-site.md). It covers setup without a starter, rendering choices, a working example and browser verification. Use the requested design and the project's own identity. Examples illustrate APIs and do not prescribe features, routes or visual style.

For a focused task, follow [routing](../adeptus-routing/SKILL.md), [data](../adeptus-data/SKILL.md) or [interactions](../adeptus-interactions/SKILL.md) as needed. For a first page, continue below.

## 1. Choose how to declare pages

- **Default:** `Page.define` and `App.define` from `@adeptus/core/web` in `src/app.ts`. The `adeptus()` Vite plugin builds the document, the browser entry and the server entry from `app`.
- **Only when the route must exist without its view** (a routes module for tests, a server or another renderer, or one tree shared by several apps): `Route.define`, `Route.tree` and `Router.Service` from `@adeptus/core`, then `WebRouter.define` with `Page.template`. See [references/routes-and-views.md](references/routes-and-views.md).
- Keep one style per app. Read the existing `src/app.ts` before adding a page.

For a new app, start from the declaration below before copying an example. Keep the generated entry unless you need a specific bootstrap hook. A custom widget, DevTools or a persistent layout alone does not need a manual entry.

## 2. Declare the page

```ts
import { Effect, Match, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  search: { tab: Schema.optional(Schema.Literals(["notes", "map"])) },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
  ssr: true,
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data }),
      Failed: () => ({}),
    }),
  view: (page, { el }) =>
    el(
      "article",
      {},
      el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
      el("a", { href: page.hrefSelf({ search: { tab: "map" } }) }, "Map"),
    ),
})
const home = Page.define({
  path: "/",
  view: (page, { el }) => el("a", { href: page.href(trail, { name: "Calima" }) }, "Calima"),
})
export const app = App.define({ pages: [home, trail] })
```

- Identity goes in path `params`, shareable controls in `search`. Decode both with Schema. Build links with `page.href`, `page.hrefSelf` or `app.href`, never by string concatenation. A search field declared as a list (`Schema.Array(Schema.String)`) reads every value of its name (`?label=a&label=b`), and links repeat the name for each value; any other field reads the first.
- Use `load: read` for a client Effect, or `load: { run: read, success: Data, error: Failure }` with `ssr: true` for SSR. Put `key`, `tags`, `staleTime` and `freshness` inside `load`. For SSR, omit `error` only when the loader cannot fail except by redirecting. Every encoded field can reach the browser. `query: ({ params }) => Route.query(MyQuery, params)` uses its own contract automatically. `ssr: false` on a page or layout defers the matched branch to the browser.
- In `head`, match the page before reading `data` (`Ready`) or `error` (`Failed`, `LoadError<E>`). Both states share `params`, `search`, `url`, `href` and `under`. Return `{}` from `Failed` to keep the generic failure title. A static `head: () => ({ title: "Trails" })` sets the same title in both states. To set `<html>` attributes from a service, such as `data-theme`, use `head: { uses: { theme: Theme }, follows: ({ theme }) => ({ mode: theme }), compute: (page, services, { mode }) => ({ htmlAttributes: { "data-theme": mode } }) }`.
- Mark the heading that should take focus after a navigation with `data-router-focus` and `tabindex: -1`.
- Put content that must work without JavaScript, including forms and their errors, in the server-rendered view. Use `query` or an SSR `load` for its data. If a streamed region starts on `loading`, only a script can replace it with a late patch.
- Use `App.layout({ path, pages, view })` with `ui.outlet()` for a shell that stays mounted. `ui.outlet()` draws the active page inside `<div data-router-outlet>` (`ui.outlet("main")` picks another tag), so in a grid or flex layout that element is the item: style `[data-router-outlet]`, not the page's root.
- `ui.stream(resource, branches, { class: "panel-region" })` puts the class on `<div data-router-region>`. That wrapper is the flex or grid item. [Size it so the panel scrolls inside the page](../adeptus-fullstack/references/queries-and-streaming.md#scroll-inside-a-panel).

## 3. Decide what stays visible

| Option                            | Behavior                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `commit: "when-ready"` (default)  | The current screen stays until the data is ready, then URL and view change together.             |
| `commit: "immediate"`             | The URL changes at once and `screens.loading` shows.                                             |
| `onLoadError: "origin"` (default) | A failed `"when-ready"` load keeps the current screen. The link gets `data-navigation="failed"`. |
| `onLoadError: "destination"`      | The failure moves to the new URL and shows `screens.error`.                                      |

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

Read [references/navigation.md](references/navigation.md) for the error screens, a function `onLoadError`, `RouterStatus` and a test.

## 4. Draw and interact

Before writing a component or browser integration, choose the owner of each value. When a browser integration needs to coordinate with application state, see the [optional worked example](references/interactive-pages.md). Read [shared state and browser integrations](references/shared-state.md) when multiple consumers need a value or a browser object survives navigation.

- Use `@adeptus/ui` for every control it covers. Check the package exports and read its `skills/adeptus-ui/SKILL.md` before building one. Import the control's subpath, such as `@adeptus/ui/button`. Never draw a raw `button`, visible `input`, `select`, `textarea`, `dialog` or `details`. Use `ui.el` only for semantic structure, links, forms and elements without a matching control.
- Describe all DOM in the view. Never query, create, patch or wire elements by hand (`querySelector`, `createElement`, `setAttribute`, `textContent =`, `classList`, `style`, `addEventListener` for UI events). Hear events with `on` in `ui.el` attrs or a control's callbacks and derive attributes from state.
- Keep each local handle in `Page.component` state with a stable, unique ID. In a list, build the ID from the row's props: `state: ({ id }: Row) => Button.local({ id: "remove-" + id })`, and also pass `key`. Draw its parts inside `handle.render`. Import `@adeptus/ui/layer.css` once in the app stylesheet. The controls are headless, so style the parts for the app.
- Give two controls of the same component that take turns at one place a `key` each, as in a list. `state` runs once for a component at a place, so without a key the second control goes on as the first: the same element, still with the focus.
- A component with `state` is drawn again each time its parent is, even with a `key` and the same props. One without `state` and with a `key` is left alone by that redraw while its props are the very same values. What it `follows` still draws it again. The `navigation` of `RouterStatus` changes several times in one navigation, so follow it low in the tree.
- A view that throws puts the page's error view in the place of the whole page, also when it throws later, on new data or a changed ref. [Catch the error in the component](../adeptus-interactions/SKILL.md#contain-a-part-that-may-throw) to lose only that part.
- Cache reusable data through a query. Put addressable state in params or search. Keep a single component's transient state in `Page.component({ state }, draw)`.
- Put shared client state in an Effect service with `SubscriptionRef`. Set `provides` on the lowest page or layout that must retain it. Components use `uses` and `follows` to read the same instance.
- Use `RouterStatus` for current, pending and failed navigation. Use `Navigator` for programmatic navigation. Do not infer router state by observing DOM mutations or trigger a synthetic link click.
- For live data from EventSource or WebSocket, [stream into a page service](../adeptus-fullstack/references/live-events.md) and let components draw it. A ref must never create or patch DOM the view can draw.
- Use `Page.ref` or `Page.elementResource` for an object bound to one element, such as a canvas or a map. The ref callback takes `(element, tools, signal)` without props and `(element, props, tools, signal)` with props. It runs again only when one of those props changes, compared with `Equal.equals`, and not on every draw. A function made during the draw is a new value each time. Use `tools.follow` or `tools.linkState` there. A bare stream subscription does not retain a router link ref. Never read browser services in a loader.
- Keep unsaved changes with the `block` of `Navigator` inside a `Page.ref` on the form: the blocker is held while the element exists, asked synchronously before each navigation (`Navigate` or `Unload`), and refuses the ones it returns true for. Fragments, actions, redirects and the navigation after a saved action are never asked.

## 5. Check

Run the project’s typecheck, lint and build scripts. Fix an `adeptus-app` lint error with what its message names, and ask before turning a rule off for a file. Test navigation with `Testing.router` and `TestClock`, and the server's HTML with `Testing.server`, as in the adeptus-verify skill. For server-rendered pages, open the page with JavaScript disabled to check the server HTML. For SPA output, load a nested URL directly in the production preview and reload it.
