---
name: adeptus-core
description: Use when adding or changing pages, layouts, routes, links, search parameters, data loading or components in an Adeptus app, or when deciding what stays on screen while a navigation loads or fails (commit "when-ready" or "immediate", onLoadError). Covers Page.define with App.define and Route.define with WebRouter.define.
---

# Build Adeptus pages

Read `node_modules/@adeptus/core/AGENTS.md` first. It matches the installed version.

## 1. Choose how to declare pages

- **Default:** `Page.define` and `App.define` from `@adeptus/core/web` in `src/app.ts`. The `adeptus()` Vite plugin builds the document, the browser entry and the server entry from `app`.
- **Only when the route must exist without its view** (a routes module for tests, a server or another renderer, or one tree shared by several apps): `Route.define`, `Route.tree` and `Router.Service` from `@adeptus/core`, then `WebRouter.define` with `Page.template`. See [references/routes-and-views.md](references/routes-and-views.md).
- Keep one style per app. Read the existing `src/app.ts` before adding a page.

## 2. Declare the page

```ts
import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  search: { tab: Schema.optional(Schema.Literals(["notes", "map"])) },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
  ssr: true,
  head: (page) => ({ title: page.data }),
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
- Mark the heading that should take focus after a navigation with `data-router-focus` and `tabindex: -1`.
- Use `App.layout({ path, pages, view })` with `ui.outlet()` for a shell that stays mounted.

## 3. Decide what stays visible

| Option                            | Behavior                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `commit: "when-ready"` (default)  | The current screen stays until the data is ready, then URL and view change together.             |
| `commit: "immediate"`             | The URL changes at once and `screens.loading` shows.                                             |
| `onLoadError: "origin"` (default) | A failed `"when-ready"` load keeps the current screen. The link gets `data-navigation="failed"`. |
| `onLoadError: "destination"`      | The failure moves to the new URL and shows `screens.error`.                                      |

Style `[data-navigation="pending"]` and `[data-navigation="failed"]` on links. Read [references/navigation.md](references/navigation.md) for the error screens, a function `onLoadError`, `RouterStatus` and a test.

## 4. Draw and interact

- The `view` draws loaded data. `Page.component({ state }, draw)` owns local state. `uses` and `follows` subscribe to services such as `RouterStatus`.
- Allocate services that live with a page or layout in `provides`. A factory receives the decoded params.
- Use `Page.ref` for browser objects that need an element and cleanup. Never read browser services in a loader.
- Keep unsaved changes with the `block` of `Navigator` inside a `Page.ref` on the form: the blocker is held while the element exists, asked synchronously before each navigation (`Navigate` or `Unload`), and refuses the ones it returns true for. Fragments, actions, redirects and the navigation after a saved action are never asked.

## 5. Check

Run `npm run typecheck`. Test navigation with `Testing.router` and `TestClock`, and the server's HTML with `Testing.server`, as in the adeptus-verify skill. Open the page with JavaScript disabled to check the server HTML.
