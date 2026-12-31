# Adeptus

Adeptus is a full-stack TypeScript framework for Effect applications. Define routes and their data loaders once, render the first screen on the server, and hydrate its data in the browser. The application and the router share one installation of Effect.

Create an app with Node.js 22.18+, 24.11+ or 26.15.1+ and npm. The starter includes Vite, Effect, a working pair of pages and a navigation test.

```sh
npm create adeptus@latest my-app -- --template app
cd my-app
npm install
npm run dev
```

For an existing Vite 8 project, install the framework and Effect. `@adeptus/ui` (headless controls) and `@adeptus/devtools` (the inspector and its MCP endpoint, with `@adeptus/ui` as a peer) are optional. Install the Adeptus packages at the same exact version.

```sh
npm install @adeptus/core effect@~4.2.0 @adeptus/ui
npm install -D @adeptus/devtools
```

This README matches the version it ships with. The guides and the API reference are at [adeptus.run](https://adeptus.run), with [llms.txt](https://adeptus.run/llms.txt) for agents. The [CHANGELOG](https://github.com/adeptus-org/adeptus/blob/main/CHANGELOG.md) lists what changed between versions, and the [examples](https://github.com/adeptus-org/adeptus/tree/main/examples) are complete applications.

## Working with a coding agent

The starter links skills during `npm install`. In an existing project, after installing `@adeptus/core`, run this once from the directory containing your application's `package.json`.

```sh
npx adeptus init
```

This links installed Adeptus skills into `.agents/skills/` and `.claude/skills/`. It includes the UI skill when available, preserves custom entries and leaves your instructions, scripts and MCP configuration unchanged. No additional packages are downloaded by the command. Rerun after adding, moving or removing dependencies. The command repairs or removes only links that still match their generated `.adeptus-*.target` records. Keep the generated links and records out of version control. Starters use `adeptus init --optional` so a filesystem that blocks linking produces a warning and installation can finish. Manual initialization reports the error with a failing exit code. On Windows, directory junctions point to absolute paths.

If your agent does not discover skills, point it to `node_modules/@adeptus/core/AGENTS.md` and the [first-site guide](skills/adeptus-core/references/first-site.md). The guide walks through a standalone Vite application without a starter.

## One Vite plugin

Put the app in `src/app.ts`. A page combines its URL, loader and view. A plain Effect loader needs an explicit public data contract to send its result to the browser. Include only fields the reader is allowed to see.

```ts
import { Effect, Match, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const home = Page.define({
  path: "/",
  load: { success: Schema.String, run: () => Effect.succeed("Trail notes") },
  ssr: true,
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data }),
      Failed: () => ({}),
    }),
  view: (page, { el }) => el("h1", {}, page.data),
})

export const app = App.define({ pages: [home] })
```

One `head` callback receives a tagged union. Both states share `params`, `search`, `url`, `href` and `under`. Only `Ready` has `data`; only `Failed` has `error` (`LoadError<E>`). Return `{}` from `Failed` to keep the generic failure title, or return a title such as `{ title: "Trail notes unavailable" }`. A static callback like `head: () => ({ title: "Trail notes" })` works unchanged and sets the same title in both states.

To draw the document from a service, such as a theme on `<html>`, give `head` an object with `uses`, `follows` and `compute(page, services, now)` in `Page.define` or `App.layout`. The server computes it for the HTML it sends. The browser computes it again when a followed `SubscriptionRef` changes.

```ts
import { Context, Layer, SubscriptionRef } from "effect"
import { App, Page } from "@adeptus/core/web"

class Theme extends Context.Service<Theme, SubscriptionRef.SubscriptionRef<"light" | "dark">>()("app/Theme") {}

const home = Page.define({ path: "/", view: (_, ui) => ui.el("h1", {}, "Home") })
export const site = App.layout({
  path: "/",
  provides: Layer.effect(Theme, SubscriptionRef.make<"light" | "dark">("light")),
  head: {
    uses: { theme: Theme },
    follows: ({ theme }) => ({ mode: theme }),
    compute: (_page, _services, { mode }) => ({ title: "Trails", htmlAttributes: { "data-theme": mode } }),
  },
  view: (_, ui) => ui.outlet(),
  pages: [home],
})
```

Only a failure shown at the destination changes the head. Loaded layouts keep their metadata. If a lower-level `Page.head` uses services, the failed route can read services from the app and surviving layouts. If a required service is missing, Adeptus skips that head and uses the fallback title.

For a Vite 8 project with ESM enabled, add this `vite.config.ts`. Vite+ projects can import `defineConfig` from `vite-plus`.

```ts
import { defineConfig } from "vite"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({ plugins: [adeptus()] })
```

The plugin generates the HTML shell, browser entry and server entry. It includes `src/style.css` when present. One build produces `dist/client` and `dist/server`. Run `node dist/server/start.mjs` with your app's runtime dependencies. The Node server listens on `127.0.0.1:3000` by default and prints the URL it answers for. Set `HOST`, `PORT` and the public `ORIGIN` behind a proxy. On `SIGTERM` it stops accepting connections, waits up to `shutdownTimeout` (10 seconds) for open responses, then cuts them and releases the app's services. A document whose first screen is not ready within `firstScreenTimeout` (30 seconds) answers 504. Form actions accept submissions only from that origin and answer others with 403. Without `ORIGIN`, a loopback listener treats `localhost`, `127.0.0.1` and `[::1]` on its port as the same origin. It serves `dist/client/assets/` with `cache-control: public, max-age=31536000, immutable`, other public files with `no-cache` and an `ETag` answered with 304, and leaves compression to a proxy or CDN in front of it. Serve assets from the client directory only. Keep the unrendered `index.html` private.

- For a public site, use `adeptus({ output: "static" })`. It renders literal paths and `404.html` at build time. For dynamic routes, export `pagePaths` from `src/app.ts` using the same data as your links. Set `hydrate: true` for browser navigation or interaction. Custom server entries must also export the paths and declare public responses with `headers: () => ({ "cache-control": "public, max-age=0" })`. A private or `no-store` response stops the build. Add `sitemap: { origin: "https://example.com" }` to write `sitemap.xml` of those pages and a `robots.txt` that points to it (one of your own in `public/` is kept). An unmatched address gets the not-found screen's heading as its `<title>`, under the heads of the layouts that loaded.
- In `vp dev`, an edit of `src/app.ts` or a module it imports redraws the screen in place when the routes keep their contract (ids, paths, nesting, and what each says of its data, guards and actions): the new views are drawn over the old ones, so the router, its store, what is typed in fields, the scroll and components' `state` stay. An edit of a route's data, or of the tree, loads the page again. A function's source is compared, not the module constants it reads. Outside the generated entry, `start`'s `App.replace(nextApp)` does the same.
- For a browser-only app, use `adeptus({ output: "spa" })`.
- Each `serve(entry, options)` call from `@adeptus/core/node` calls `entry.dispose()` if provided when the listener closes or fails to bind. To share services across listeners, take `const { dispose, ...app } = entry` and pass `app` to every `serve` call. Your host must call `await dispose?.()` once after all startup attempts settle and all successful listeners finish closing, even if none started.
- A Fetch host can use `adeptus({ adapter: "fetch" })` and import `fetch` from `dist/server/fetch.mjs`. Serve the client assets alongside it. For Cloudflare, pair `adeptus({ adapter: "cloudflare" })` with the platform plugin and `createWorker` from `@adeptus/core/worker`. The platform owns the Worker environment.
- For local inspection with the optional `@adeptus/devtools` and `@adeptus/ui` packages installed, set `devtools: true`. The generated browser entry loads the panel during development. The devtools bridge and its MCP endpoint answer only loopback connections from this machine, even when Vite listens on the network with `--host`.

### Browser support

The browser router runs on the Navigation API: Chromium-based browsers, Safari 26.2 and later, and current Firefox. Without it, what still works depends on the output:

| Output                                                        | Without the Navigation API                                                                                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server` (the default, and the Cloudflare and Fetch adapters) | The server's pages work: links and native forms load whole documents. Nothing on the page hydrates, so enhanced forms and client-only interactions do not run. |
| `static` with `hydrate: true`                                 | The prerendered pages and their links work as plain documents. Nothing hydrates.                                                                               |
| `static`                                                      | Unaffected: no script runs.                                                                                                                                    |
| `spa`                                                         | The app cannot start. The generated browser entry tells the reader to update the browser instead of showing an error.                                          |

### Share a layout

Group pages under a common path. Each page keeps its full URL. The [Trail notes starter](https://github.com/adeptus-org/adeptus/tree/main/packages/create-adeptus/templates/src) already has a layout, which draws its `Progress` line and `Failure` notice. Add a header to it:

```ts
const shell = App.layout({
  path: "/",
  pages: [home, trail],
  view: (_, ui) => ui.el("div", {}, Progress(ui, {}), Failure(ui, {}), ui.el("header", {}, "Trail guide"), ui.outlet()),
})

export const app = App.define({ pages: [shell] })
```

The page at the layout's own path is its index. The header stays mounted while the outlet switches between child pages. A layout can contain other layouts. Existing links such as `app.href(trail, { name: "Calima" })` still target the page directly.

For a dynamic layout like `/teams/:team`, reuse the same parameter schema in the layout and its pages. Use `app.href` for links that need query fields declared only on a layout. It knows the whole tree. Inside a view, `page.href` sees the target page’s own fields. It cannot see which pages the app mounts: the app is declared from its pages, so a page's view naming the app's type would make that type refer to itself. A `page.href` to a page left out of `App.define` therefore compiles, and throws `RouteNotMounted` when the view is drawn, on the server or in the browser. `app.href` refuses it at compile time, and a test that draws each page catches it in a view. To keep a required language in those links, share `const search = { lang: Schema.String }` between the layout and its pages and pass `{ search: page.search }` to `page.href`.

### Load a page's view with its data

Give `view` as `Page.lazy` to keep a page's view out of the app's first chunk. Its module loads beside the page's data, once. The view's module cannot name the page's type, which refers back to it, so it types the page by what it reads:

```ts
// trail.view.ts
import type { Page } from "@adeptus/core/web"

export const trailView = (page: { readonly data: string }, { el }: Page.TemplateUI) => el("h1", {}, page.data)

// app.ts
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed(params.name),
  view: Page.lazy(async () => (await import("./trail.view")).trailView),
})
```

### Split a large app into files

A component that calls `app.href` imports the app, and the app imports its pages. If a page also imports its view, the files form a circle, and which one loads first decides whether it works. Break the circle at the view:

- Define the pages and the app in `app.ts`, each page with a `Page.lazy` view.
- Put the links in `links.ts`, as functions that return `string`. Views and components import them from there.
- Keep the services that pages name in `provides` in files of their own, without components or links.

```ts
// links.ts
import { app, trail } from "./app"

export const trailHref = (name: string): string => app.href(trail, { name })
```

### Link to filters on the current page

Use `page.hrefSelf` inside a page's own initializer. It avoids the circular inference that `page.href(home, ...)` can cause inside the declaration of `home`.

```ts
import { Schema } from "effect"
import { Page } from "@adeptus/core/web"

export const home = Page.define({
  path: "/",
  search: {
    status: Schema.optional(Schema.Literals(["open", "closed"])),
    q: Schema.optional(Schema.String),
  },
  view: (page, ui) =>
    ui.el(
      "nav",
      {},
      ui.el("a", { href: page.hrefSelf({ search: { ...page.search, status: "open" } }) }, "Open"),
      ui.el("a", { href: page.hrefSelf({ search: { q: page.search.q } }) }, "Any status"),
      ui.el("a", { href: page.hrefSelf() }, "Clear filters"),
    ),
})
```

`hrefSelf` keeps the active path and fields declared only by other levels of the branch. It replaces this level's search. Spread `page.search` to keep its other fields. Supply every required key. Undeclared query parameters and fragments are dropped.

`hrefSelf` cannot change the path. When a page links to another page of its own kind, such as one trail to the next, put `app.href` in a helper with an explicit return type. The type ends the circular inference:

```ts
const trailHref = (name: string): string => app.href(trail, { name })
```

| Search field                        | URL without that parameter                | Link input                         |
| ----------------------------------- | ----------------------------------------- | ---------------------------------- |
| `Schema.String`                     | Invalid address (400)                     | Required string                    |
| `Schema.optional(Schema.String)`    | The key is absent                         | Omit the key or pass `undefined`   |
| `Schema.optionalKey(Schema.String)` | The key is absent                         | Omit the key or supply a string    |
| `Schema.UndefinedOr(Schema.String)` | The key is present with value `undefined` | Pass the key, even for `undefined` |

For a filter that can be omitted, start with `Schema.optional`. The router restores required keys that accept `undefined` when decoding a URL. This convention only applies to route search. An empty `?q=` still supplies an empty string, and a value outside a declared set still fails validation.

### Generate a static site from data

In the static starter, adding a name to `trails` adds both the link and the document. To migrate an existing project, remove the fixed `prerender` list in `vite.config.ts` and export the paths after defining `app` in `src/app.ts`.

```ts
export const pagePaths = [app.href(home), ...trails.map((name) => app.href(trail, { name }))]
```

An explicit `prerender` list still takes precedence when you want to control which URLs get published.

### Add server services when a page needs them

Export an array named `queries` of explicit `Query.endpoint` declarations from `src/app.ts`. The generated browser entry provides those queries automatically. To add application services, export `const client = { provide: myLayer }`. The layer can use the generated query services during setup. Its own bindings take precedence for the services it implements. All other endpoints remain available after hydration and form submissions.

Keep database connections, credentials and write implementations in `src/entry.server.ts` or modules ending in `.server.ts`.

```ts
import { createServerEntry } from "@adeptus/core/server"
import { app, queries } from "./app"
import { actions, appServices, servicesFor } from "./services.server"

export const { render, handleRequest, apiPrefixes, dispose } = createServerEntry(app, {
  queries,
  actions,
  appLayer: appServices,
  requestLayer: (request) => servicesFor(request),
  scriptNonce: import.meta.env.PROD,
})
```

The entry handles documents, query endpoints and bound form actions. `appLayer` is built once per entry and released by `dispose`; the request layer is built for each request over it. Supply the caller's identity and permissions in the request layer. A service available on the server still needs an explicit endpoint for browser requests. The generated entry enables script nonces on production SSR. Keep the nonce setting in sync if you own the entry.

For a custom mount, supply `src/entry.client.ts`. A custom `index.html` controls its own scripts and styles. Include `<!--router-view-->` in `#view` and `<!--router-tail-->` after it. Point the module script at `/__adeptus/client.js` to keep the generated client.

### Connect a form to a server action

Declare each form once in the page's `actions` object. The key is the intent. `page.intent("rename")` generates the submit button's name and value, and TypeScript checks that the intent exists. Draw the fields and the submit button with `Input` and `Button` from `@adeptus/ui` inside the native form, so it submits with and without JavaScript.

```ts
import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"

const Fields = Page.component(
  {
    state: () => ({
      name: Input.local({ id: "profile-name" }),
      save: Button.local({ id: "profile-save", type: "submit" }),
    }),
  },
  (intent: { name: "intent"; value: "rename" }, _, ui) => {
    const { name, save } = ui.state.value
    return ui.el(
      "div",
      {},
      name.render({}, () => Input.Root(ui, name, { attrs: { name: "name", "aria-label": "Display name" } })),
      save.render({}, () => Button.Root(ui, save, { attrs: intent }, "Save")),
    )
  },
)

export const editor = Page.define({
  path: "/profile",
  actions: {
    rename: FormAction.define({
      input: Schema.Struct({ name: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a name" })) }),
      success: Schema.Boolean,
      error: Schema.String,
    }),
  },
  view: (page, ui) => ui.el("form", { method: "post" }, Fields(ui, page.intent("rename"))),
})

export const app = App.define({ pages: [editor] })
```

`Schema.Trim` removes surrounding spaces while decoding, so `"Ada "` arrives as `"Ada"` and a blank name fails with the message. `Schema.Trimmed` would instead refuse any value with surrounding spaces.

Create `src/profile.actions.server.ts`. The default export handles every intent on this page. TypeScript infers the input, result and errors from the contracts. Here `saveName` authenticates the request, checks ownership and returns an `Effect<boolean, string>`.

```ts
import { ServerActions } from "@adeptus/core/server"
import { editor } from "./app"
import { saveName } from "./profile.server"

export default ServerActions.forPage(editor, {
  rename: ({ request, input }) => saveName(request, input.name),
})
```

With `adeptus()`, Vite finds `src/**/*.actions.server.ts` at startup and build time. Only the default export of each module is read: a named export is not a binding. The generated server entry, and the one an app with no server modules gets, refuses to start, with `InvalidDeclaration` naming the page and intent, when a form declared in a page's `actions` object has no binding. Adding or removing a group during development refreshes the server imports. Keep `src/.adeptus/` out of version control. The app and Cloudflare starters run `adeptus sync && tsc --noEmit` in `npm run typecheck`. In an existing app, add that script and include `"src/.adeptus/*.ts"` in `tsconfig.json` so TypeScript checks the generated server entry. Run the type check before deploying. `adeptus sync --check` reports stale generated files without writing them. Sync also writes `src/.adeptus/client.check.ts`: `tsc` then reports a service a route or page reads in the browser that neither `client.provide` nor the endpoints in `queries` supply, and an exported endpoint of a `Query.define`, which the browser cannot read.

In the browser a form posts with the global `fetch`. Provide `FormAction.Fetch` in `client.provide` (`Layer.succeed(FormAction.Fetch, myFetch)`) to send it through another one, a test's or one that adds a header. A request that does not come back fails with `FormRequestError`, whose `cause` holds what went wrong underneath; the action's status shows it as `Failed`.

An input schema decodes every field the form sends: a name sent once holds its value, text or a `File`; a name sent more than once (checkboxes, a multiple select, `<input type="file" multiple>`) holds all its values. `FormAction.many(Schema.String)` decodes either as a list, `[]` when none was sent; `FormAction.many(Schema.File)` does the same for files, and `Schema.File` takes one. A form with a file input needs `enctype="multipart/form-data"` to send it without JavaScript, and `maxFormBytes` bounds what the server reads. The status's `input` keeps only the text fields.

A submission larger than 1 MiB is answered with 413 before it is parsed, whether its `Content-Length` says so or its body grows past the limit. Export `options = { maxFormBytes }` from `src/app.server.ts`, or pass it to `createServerEntry`, to raise the limit for forms that upload files.

### Redirect after saving

The third argument to `ServerActions.forPage` configures each intent. Use a path for a fixed destination or a function of the decoded success value. In a server module that imports the app and the issue pages, a create handler can use the ID assigned by the database.

```ts
export default ServerActions.forPage(
  newIssue,
  {
    create: ({ input }) => insertIssue(input),
  },
  {
    create: { redirect: (created) => app.href(issueDetail, { id: created.id }) },
  },
)
```

For a delete handler use `{ remove: { redirect: "/" } }`. Only successful writes redirect. The destination must have the same origin. A fixed path is checked when it is bound and a cross-origin one throws `InvalidDeclaration`. A function's destination is known only after the write: if it leaves the origin, the server logs a warning and answers as if there were no redirect. A native form gets a 303. With JavaScript the server sends the result and a `Location` header, and the router replaces the history entry and reads the destination afresh. A later navigation wins over a slow response.

Use `{ add: { nativeRedirect: "/cart" } }` when JavaScript opens a cart drawer in place and a native POST should open the cart page. `nativeRedirect` accepts the same values as `redirect` and overrides it only for native forms.

Without an explicit redirect, a native form returns to its URL. An enhanced form stays on the current screen and revalidates its data. A form keeps its fields by default. To restore the initial field values after a successful submission, opt in on the submit button.

```ts
import { Form } from "@adeptus/core/web"

save.render({}, () => Button.Root(ui, save, { attrs: { ...intent, ref: Form.resetOnSuccess() } }, "Save"))
```

The ref preserves edits made while waiting for a reply. If a component stores a draft in `ui.state`, clear the draft in the form's `on.reset` handler too. For example, use `on: { reset: () => ui.state.set({ text: "" }) }` for a component whose state is `{ text: string }`. `Textarea.Root` from `@adeptus/ui/input` takes the draft as `attrs: { name: "body", value: text }`. An explicit value takes precedence over child text and is escaped in server HTML.

### Revalidate after a save

The router applies a pending optimistic change to the screen, not to the stored value. A refusal removes that change. After a save the router reconciles the optimistic key with a read, and `invalidates` controls what else it refreshes:

- **Omitted:** Revalidate the visible page, layouts and resources, including the queries they call with `.get()`. Each input must be revalidated after the save, even if its previous value was fresh.
- **Named targets:** `invalidates: ({ params }) => [Route.query(ProjectById, params)]` expires that entry and results derived from it. Use the query itself for all its entries, or a tag for a group. Target the source that changed: expiring a projection alone does not invalidate its inputs.
- **Empty list:** `invalidates: () => []` skips additional invalidation. Use it for a write that does not change other displayed data.

Overlapping reads can share a compatible fetch, including its typed failure. Once the fetch ends, a failure leaves nothing for the next read, so `Effect.retry` can run the whole query again. With `Cache.none`, two consecutive `.get()` calls always fetch twice. Memory and storage can reuse a fresh success validated after the save. During a refresh, a page and its mounted resources bound to the same `Route.query` receive one result together. A resource declared later makes its own read through the store. With `Cache.none`, it can join a compatible fetch still in flight. Once that fetch finishes, a new read starts a new fetch.

When routers share a store, only the router that saved refreshes its whole screen. The others follow the affected keys.

An action that cannot compute its targets falls back to full revalidation without repeating the write. A failed revalidation does not undo a confirmed write.

### Observe a form or follow a link

`RouterStatus` and `Navigator` are built into `@adeptus/core/web`. In `Page.component`, the second argument of `follows` receives the component's props. Type them there to infer the draw function's props. A component can switch the ref it follows when its props change.

Add this component to the profile module. It observes only the `rename` action declared by `editor`. The success codec makes `result` a boolean. A submission that did not save is one of three cases: `Invalid` carries `issues` (each field the input schema refused, by path), `Refused` the action's declared `error`, typed by its contract, and `Failed` only a `message` (the request did not come back, a guard refused it, or a defect). Every case but `Idle` carries the fields as sent in `input`. `Form.field(action, { name: "name", id: "profile-name" })` gives the input `aria-invalid` and `aria-describedby` and the id of the element that shows its issues.

When a native POST is invalid or refused, the server draws the page again with the `Invalid` or `Refused` status and HTTP 422 unless the refusal declares another `httpApiStatus`. The page keeps that status through hydration until the next submission. Only the fields listed in the binding's `fields` return in `input`. If the server cannot draw the page (for example, there is no shell or the page is browser-only), it returns a bare form with those fields instead.

**Without JavaScript, the form and its feedback must be in the initial HTML.** Keep both outside `ui.stream` and use the page's `query` or server-rendered `load` for their data. A 422 or 409 can carry the right message in a [late patch](#choose-the-first-read-of-a-deferred-resource) that the browser never displays.

```ts
import { Match } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"

export const Feedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.action(editor, "rename") }),
  },
  (_, __, ui, { action }) =>
    ui.el(
      "p",
      { role: "status" },
      Match.valueTags(action, {
        Idle: () => "",
        Pending: () => "Saving…",
        Succeeded: ({ result }) => (result ? "Saved" : "Unchanged"),
        Invalid: ({ issues }) => issues.map((issue) => issue.message).join(" "),
        Refused: ({ error }) => error,
        Failed: ({ message }) => message,
      }),
    ),
)

export const Link = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }, { href }: { href: string; label: string }) => ({
      link: status.link(href),
      current: status.page,
    }),
  },
  ({ href, label }, _, ui, { link, current }) =>
    ui.el(
      "a",
      { href, "aria-current": current.href === href ? "page" : undefined },
      Match.value(link).pipe(
        Match.tag("Loading", () => "Opening…"),
        Match.orElse(() => label),
      ),
    ),
)

export const Back = Page.component(
  { state: () => ({ back: Button.local({ id: "back" }) }), uses: { nav: Navigator } },
  (_, { nav }, ui) => {
    const { back } = ui.state.value
    return back.render({}, () => Button.Root(ui, back, { attrs: { on: { click: () => nav.back } } }, "Back"))
  },
)

export const Progress = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ navigation: status.navigation }),
  },
  (_, __, ui, { navigation }) =>
    ui.el("div", {
      role: "progressbar",
      ...Match.valueTags(navigation, {
        Idle: () => ({ hidden: true }),
        Pending: ({ phase }) => ({ "data-phase": phase }),
      }),
    }),
)
```

`status.failure` is `Failed`, with `href` and `error`, after a navigation that failed where it started, until the next one has passed its guards. It clears as `status.navigation` becomes `Pending`, so a slow guard leaves it there meanwhile, as it leaves a link's failed mark. Use it to say that a navigation from code did not open its page: no link carries `data-navigation="failed"` there.

`status.refresh` tells whether the data on screen could be loaded again behind it. When a reload started by `invalidate`, a save or stale data fails, the router keeps the screen and the status is `Failed`, with the `key` (what `ProjectById.keyOf(args)` returns) and `error` of each query. Invalidate the query again to retry. A new attempt, a successful read or leaving the screen clears its failure. A resource that fails to reload shows it in its own state.

```ts
export const Stale = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ refresh: status.refresh }),
  },
  (_, __, ui, { refresh }) =>
    ui.el(
      "p",
      { role: "status" },
      Match.valueTags(refresh, {
        Idle: () => "",
        Failed: ({ failures }) => `This page may be out of date. ${failures[0].error.message}`,
      }),
    ),
)
```

A component drawn by the very page it observes cannot name that page: `status.action(editor, "rename")` inside a component of `editor`'s view makes each type refer to the other. Declare the contract once and follow it with `status.form(rename)` instead. It is typed by the contract alone and follows the latest run, on the page shown, of the action declared with it, whatever the intent:

```ts
export const rename = FormAction.define({
  input: Schema.Struct({ name: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a name" })) }),
  success: Schema.Boolean,
  error: Schema.String,
})

const Saved = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ action: status.form(rename) }),
  },
  (_props: {}, _services, ui, { action }) =>
    ui.el(
      "p",
      { role: "status" },
      Match.value(action).pipe(
        Match.tag("Pending", () => "Saving…"),
        Match.tag("Invalid", ({ issues }) => issues.map((issue) => issue.message).join(" ")),
        Match.tag("Refused", ({ error }) => error),
        Match.tag("Failed", ({ message }) => message),
        Match.orElse(() => ""),
      ),
    ),
)

export const editor = Page.define({
  path: "/profile",
  actions: { rename },
  view: (page, ui) => ui.el("form", { method: "post" }, Fields(ui, page.intent("rename")), Saved(ui, {})),
})
```

`status.action(editor, "rename")` tracks the latest submission on the current path for that route and intent. On success, `input` contains the submitted strings and `result` contains the decoded value. To build a schema with a typed matcher, use `ActionStatus(Schema.Boolean)` from `@adeptus/core`.

In an element ref, `tools.actionState(editor, "rename", listener)` follows the same typed action. Use `tools.submitState(button, listener)` to distinguish two buttons that submit the same intent.

For programmatic navigation return `nav.go(href)`, `nav.go(href, { history: "replace" })`, `nav.back` or `nav.forward` from an event handler. Use plain anchors for destinations that should work without JavaScript.

### Keep unsaved changes

`router.block(blocker)`, or `Navigator`'s `block` in a component or a ref, refuses the navigations the blocker says to for as long as its scope lasts. The blocker is asked synchronously, before anything of a navigation runs, with a `NavigationAttempt`: `Navigate` with its `url`, `kind` (`push`, `replace`, `traverse` or `reload`) and `document` (true for an address the router does not answer for), or `Unload` when the browser leaves the page by itself (the tab closes, an address is typed), where only the browser's own prompt can ask the reader. A refused link, form, Back or Forward leaves the URL and the screen where they are; a refused `router.navigate` fails with `NavigationAborted` whose `reason` is `"blocked"`. Fragments of the page, actions, guard redirects and the navigation a saved action leads to are never asked. Browsers let a page cancel Back and Forward only between entries of its own document, and some only after the reader interacted with the page: a Back the browser does not let the page cancel goes on. A link or form of the app is asked as the `Navigate` it is, never as an `Unload`, even in WebKit, which asks the page `beforeunload` before it says where a link goes. After a refused Back, WebKit's own history stands one entry behind the page it shows, so the reader's next Back skips an entry; its Navigation API does not say so, and the router cannot mend it. The same holds over `layerMemory`, and `start`'s app gives `block(blocker)`, which returns the function that lets it go.

This ref holds a blocker while the form is on screen. The reader confirms before leaving it with edits, and the browser asks before the tab closes:

```ts
import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Textarea } from "@adeptus/ui/input"

const edited = (form: HTMLFormElement) =>
  Array.from(form.elements).some(
    (field) =>
      (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue,
  )

const keepEdits = Page.ref<HTMLFormElement>()((form) =>
  Effect.gen(function* () {
    const nav = yield* Navigator
    yield* nav.block(
      (attempt) => edited(form) && (attempt._tag === "Unload" || !window.confirm("Leave without saving your changes?")),
    )
  }),
)

const Body = Page.component({ state: () => ({ body: Textarea.local({ id: "note-body" }) }) }, (_: {}, __, ui) => {
  const { body } = ui.state.value
  return body.render({}, () => Textarea.Root(ui, body, { attrs: { name: "body", "aria-label": "Note" } }))
})

export const note = Page.define({
  path: "/notes/new",
  view: (_, ui) => ui.el("form", { method: "post", ref: keepEdits() }, Body(ui, {})),
})
```

### Supply services per request

Server services have two lifetimes. Export them from `src/app.server.ts`:

- `appLayer` is built on each server entry’s first request and released by that entry’s `dispose`. Use it for a database pool, an HTTP client, configuration, or the app's `Logger` and `Tracer`, which the framework's own logs use too.
- `services` is built for each request and released after its response body ends, including streamed entries. It accepts an Effect Layer or a function from the current `Request` to a Layer, and can use what `appLayer` provides. A Layer it shares with `appLayer` is not built again. Use it for the session, the caller's permissions or a client authorized for the current user.

**Vite dev entries can overlap.** When an edit replaces the server entry, the next request can build a new `appLayer` before the old entry's `dispose` runs. The old entry keeps its services and scoped fibers until its last response ends or disconnects. An SSE connection can keep it alive indefinitely.

Keep exclusive resources outside the reloaded entry. For example, let one separate process load a log directory and serialize writes. Each entry's `appLayer` can own a client that sends reads and writes to that process. A lock local to one entry cannot protect the directory from the other.

```ts
// src/app.server.ts
import { Layer } from "effect"
import { Database } from "./database.server"
import { Accounts } from "./accounts.server"

export const appLayer = Database.layer
export const services = (request: Request) => Accounts.forRequest(request)
```

The generated server entry checks the combined requirements. You can also export [an Effect HTTP Layer](#use-effect-http) as `routes`, server entry `options` and a `dispose` callback here. The callback runs after the application services and routes are released. In your own `src/entry.server.ts`, pass `appLayer` and `requestLayer` to `createServerEntry` and export its `dispose`. The [notes app](https://github.com/adeptus-org/adeptus/tree/main/scripts/application-pilot/src) shares one account between queries and actions.

For an interchangeable set of writers, replace the action module above with this version.

```ts
// src/profile.actions.server.ts
import { ServerActions } from "@adeptus/core/server"
import { editor } from "./app"

export const profile = ServerActions.service(editor)
export default profile.bindings
```

```ts
// src/app.server.ts
import { Layer } from "effect"
import { profile } from "./profile.actions.server"
import { saveName } from "./profile.server"

export const services = (request: Request) =>
  Layer.succeed(profile.Key, {
    rename: ({ input }) => saveName(request, input.name),
  })
```

### Sign in with a session cookie

`signedCookieSession` keeps the caller's identity in an HMAC-signed `HttpOnly`, `SameSite=Lax` cookie with a signed expiry. Build it for each request. It provides `SessionIdentity`, which the router ships with each render, and `SignedSession`, whose `signIn` and `signOut` set or expire the cookie on the action's response.

```ts
// src/app.server.ts
import { Config, Effect, Layer } from "effect"
import { signedCookieSession } from "@adeptus/core/server"

export const services = Layer.unwrap(
  Effect.gen(function* () {
    const secret = yield* Config.Redacted("SESSION_SECRET") // at least 32 characters
    return signedCookieSession({ name: "sid", secret, maxAge: "7 days" })
  }),
)
```

```ts
// src/login.actions.server.ts
import { Effect } from "effect"
import { ServerActions, SignedSession } from "@adeptus/core/server"
import { login } from "./app"
import { checkPassword } from "./accounts.server"

export default ServerActions.forPage(
  login,
  {
    signIn: ({ input }) =>
      Effect.gen(function* () {
        const user = yield* checkPassword(input.email, input.password)
        yield* Effect.orDie((yield* SignedSession).signIn(user.id))
        return true
      }),
    signOut: () => Effect.as(Effect.orDie(Effect.flatMap(SignedSession, (session) => session.signOut)), true),
  },
  { signIn: { redirect: "/" }, signOut: { redirect: "/login" } },
)
```

Guard private routes with `SignedSession`'s `identity`: a guard runs before a route's services and loaders, for documents and form actions alike. Query endpoints have no route, so authorize them as described in [Use Effect HTTP](#use-effect-http). Every form action keeps its same-origin check (`Origin`, `Sec-Fetch-Site` or `Referer`) whatever the session does.

For other cookies and headers, use `ResponseHeaders` from an action, a guard, a query endpoint or the request's Layer: `append(name, value)`, `setCookie(name, value, options)` and `expireCookie(name)`. They go out with the action's 303, JSON or 422 reply, and with a document once its first screen is drawn. A document that sets a cookie is sent `private, no-store`. Adeptus writes `content-type`, `cache-control`, `location` and `set-cookie` itself: `append` refuses them with `ReservedHeader`.

If you already have `src/entry.server.ts`, it takes precedence. Import `{ actions }` from `"./.adeptus/actions.server"` there to use the discovered groups, or register individual `ServerActions.bind` bindings yourself. The generated array is empty until you add an action module. A manual entry replaces the service check too. Run `adeptus sync` before switching, and use the generated `src/.adeptus/entry.server.ts` as your starting point. The CLI warns if it cannot find a `ServerCheck` in the manual entry.

For optimistic updates or a custom client handler, keep the callback form of `actions` and pass the shared form contract explicitly to `ServerActions.bind`.

## Define a route and its page separately

The route loads a string. The route tree assigns it a URL, and the page template renders the loaded value as a heading.

```ts
import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"

const home = Route.define({ ssr: true, load: { success: Schema.String, run: () => Effect.succeed("Home") } })
const tree = Route.tree([{ path: "/", route: home }])
class AppRouter extends Router.Service<AppRouter>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: AppRouter,
  pages: {
    "/": {
      views: {
        ready: Page.template(home, (page, { el }) => el("h1", {}, page.data)),
      },
    },
  },
})
```

`Route.tree` derives page IDs from full path patterns, including parent segments. A layout at `/projects/:id` uses `layout:/projects/:id`, its index uses `/projects/:id`, and the `edit` child uses `/projects/:id/edit`. Use those keys in `pages`. Give a route an explicit `id` to keep a stable name when moving it or to disambiguate layouts sharing the same path.

### How loaders share data

Choose one source per route. Use `query: ({ params }) => Route.query(ProjectById, params)` to describe a shared entry from `params`, `search` and `url`. The match prepares the entry once. Use `load` for a plain Effect. Only execution receives `signal`, `cache`, `respond` and `formData` (null outside form submissions).

Use `yield* ProjectById.invalidate({ id })` to expire one entry and `yield* ProjectById.invalidateAll` to expire the family. Both reject answers already loading. For a live feed, use `refresh({ id })` or `refreshAll`: the answer under way reaches the screen and one more read follows it. An explicit `undefined` goes through the argument schema like any other value.

Omit `key` when defining a loader. Adeptus derives the cache entry from the data source.

- A page with an Effect loader uses its route ID, pathname and search string. The URL fragment has no effect.
- A layout with an Effect loader uses its route ID and matched path prefix. Navigating between children or changing the search string reuses the layout entry.
- A `Route.query` loader uses the query name and its schema-encoded arguments in canonical order. Two routes reading the same query with the same arguments share one entry. TypeScript rejects a separate route `key` here.

An Effect loader can override `key` when the URL and the data vary independently. For example, a page can ignore `?tab=` if the tab only changes presentation. Include every input that changes the data. Routes that share an entry must also share its data contract.

Low-level `Store.read` calls in `@adeptus/core/advanced` take a `DataKey`. For a query, get it with `yield* query.keyOfEffect(args)`. Use `page.dataKey` for the current load. The standalone `route.cacheKey` helpers require an explicit `id` because a descriptor can belong to multiple trees.

`yield* AppRouter` gives app code the router's `Navigator`: its `state` and `changes`, `navigate`, `preload`, `back`, `forward`, `block`, `submit`, `act` and `store`. A renderer reads what it draws from `yield* AppRouter.Drawing`, and a host waits for the first screen with `yield* AppRouter.FirstScreen`. `WebRouter.layer` and `AppRouter.layer` provide all three. Observe commits with `router.changes`, or `drawing.subscribe(listener)` from the `Drawing`. A renderer registers synchronous drawing with `drawing.subscribeRenderer(draw)`. A drawing failure fails the commit. An observer failure is reported separately.

## Local component state

Declare a component once at module scope. Each occurrence gets its own model, even when two siblings receive identical props.

```ts
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"

const Counter = Page.component(
  { state: ({ id }: { id: string }) => ({ count: 0, add: Button.local({ id }) }) },
  (_props, _services, ui) => {
    const { count, add } = ui.state.value
    return add.render({}, () =>
      Button.Root(
        ui,
        add,
        { attrs: { on: { click: () => ui.state.update((s) => ({ ...s, count: s.count + 1 })) } } },
        count,
      ),
    )
  },
)

const Counters = Page.component({ uses: {} }, (_props, _services, ui) =>
  ui.el("section", {}, Counter(ui, { id: "first" }), Counter(ui, { id: "second" })),
)
```

`ui.state.value` is the snapshot for this draw. Return `ui.state.set(value)` to replace it or `ui.state.update(fn)` to calculate the next value from the latest one. The event handler returns an Effect that the renderer runs. A local change redraws its component. Use `uses` and `follows` alongside `state` for data shared with other components.

Within a mounted parent, the renderer matches the component definition and its place in the template. An empty `ui.when` keeps the places after it stable. In a changing list, give each row a stable key, as in `cities.map(city => Counter(ui, { key: city.slug, id: city.slug }))`. Keys are unique among siblings and belong to the renderer. Changing a key starts a fresh mount. Removing a row discards its state, even if the same key returns later.

The initializer receives the props of the mount's first draw, without `key`. Use them to give each row's controls their own IDs. Annotate the props on `state` and the draw function infers them. Later props reach the draw function but do not run the initializer again.

```ts
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"

const Remove = Page.component(
  { state: ({ id }: { id: string; title: string }) => Button.local({ id: "remove-" + id }) },
  ({ title }, _, ui) => ui.state.value.render({}, () => Button.Root(ui, ui.state.value, {}, "Remove ", title)),
)
// In a list: tasks.map((task) => Remove(ui, { key: task.id, id: task.id, title: task.title }))
```

Keep the initializer pure and deterministic. Server rendering and hydration initialize separately. Use `Page.ref` for resources that need a browser element and cleanup.

If the browser's first drawing differs from the server's, the browser corrects the server's elements in place: a changed text or attribute keeps its element. An element of another kind is made anew, and one more or one less can also make its later siblings be made anew. No warning says so. Draw what only the browser knows, such as a panel the reader left open, as a changed attribute.

### Own an imperative object for one element

Use `Page.elementResource` when a ref needs to share its acquired value with subsequent draws or a sibling's event handler. Allocate one handle per element in `state`, next to the `@adeptus/ui` handles of its controls. This example assumes an application function `mountMap(canvas)` that returns a map with `select`, `reset` and `destroy` methods.

```ts
const MapPanel = Page.component(
  {
    state: () => ({
      scene: Page.elementResource<HTMLCanvasElement>()((canvas) =>
        Effect.acquireRelease(
          Effect.sync(() => mountMap(canvas)),
          (map) => Effect.sync(() => map.destroy()),
        ),
      ),
      reset: Button.local({ id: "reset-map" }),
    }),
  },
  (props: { city: string }, _, ui) => {
    const { scene, reset } = ui.state.value
    return ui.el(
      "section",
      {},
      ui.el("canvas", { ref: scene.bind((map) => map.select(props.city)) }),
      reset.render({}, () =>
        Button.Root(ui, reset, { attrs: { on: { click: () => scene.use((map) => map.reset()) } } }, "Reset"),
      ),
    )
  },
)
```

Acquisition runs on the client in the element's ref scope. An asynchronous acquisition receives the latest committed draw when ready. Later commits reuse the same object. `use` runs a synchronous command only while the resource is available. It drops early or late commands. Removing the element interrupts pending acquisition and closes the scope. [Orbit's map](../../examples/orbit/src/map.ts) shows a lazy import and keyed component lifetime.

## Server rendering and hydration

With `query: ({ params }) => Route.query(TrailByName, params)`, the router uses the query's `success` and `error` codecs and renders on the server by default. Set `ssr: false` on a page or layout to load the entire matched branch in the browser. Services used only by that page's query, ready view or head need no server Layer. A shared layout still needs its view services on the server when another child can render there. Guards, branch Layers and loading screens can still run on the server.

Use `load: read` for a client-side Effect. To configure the loader, use `load: { run: read, key, tags, staleTime, freshness }` with just the options you need. Set `ssr: true` alongside `load: { run: read, success: Trail, error: TrailFailure }` to render on the server and reuse the result in the browser. Cover every typed failure except redirects with `load.error` or handle it inside `run`. **Any field either codec encodes can reach the browser.** Without `ssr: true`, `load.success` can still validate a shared memory key without publishing the result.

Each level authorizes access and builds its Layer before the next level starts. If any level lacks a public contract or uses a redacted codec, the client loads the whole branch. A route without a loader needs no configuration. A server redirect returns HTTP 302, or the status of `Route.redirectWith`, without running the destination.

A document is sent `private, no-store` unless `headers(request)` says otherwise: return a `cache-control` there, by path, to let a CDN keep a public page (`public, s-maxage=60, stale-while-revalidate=600`); a document drawn from a `no-store` read or one that sets a cookie stays private whatever it says. To hold addresses to one spelling, set `trailingSlash: "never"` (or `"always"`) in the handler options (`options` in `src/app.server.ts`): the other spelling answers a 308 to it before anything runs.

### Keep public pages and revalidate them on demand

With no CDN in front (`node dist/server/start.mjs`), the server can keep those public pages itself: set `keepDocuments: { entries: 500 }` in `options`. A document whose final headers say `public` with `s-maxage` (or `max-age`), and nothing that makes it one reader's (a cookie it sets, a `no-store` read, a late entry, a `Vary` beyond encodings), is kept by its path and query. While fresh it is served from memory with an `Age`; within its `stale-while-revalidate` it is served stale while it is drawn again behind it, once per address. Forget pages at once when their data changes: from an action, `yield* KeptDocuments` (from `@adeptus/core/server`) and call `revalidate(["/posts/" + id])`; from outside, the `revalidate(paths)` of the server entry or of what `serve` returns (a deploy or CMS hook). A path forgets every query of it.

```ts
// src/app.server.ts
export const options = {
  keepDocuments: { entries: 500 },
  headers: (request: Request) =>
    new URL(request.url).pathname.startsWith("/blog/")
      ? { "cache-control": "public, s-maxage=60, stale-while-revalidate=600" }
      : {},
}
```

On Cloudflare Workers each isolate keeps its own memory, so leave `keepDocuments` off there: send the same `cache-control` and let the CDN keep the page (a Cache Rule that caches HTML, or the Cache API), and purge it with Cloudflare's purge-by-URL API where an action would call `revalidate`. A script nonce (`scriptNonce`) is part of a kept page, as it is of one a CDN keeps.

### Show a page error and return the right HTTP status

An unmatched URL goes to `screens.notFound` with status 404. A matched page can fail while loading its data. A failure its query (or `load.error`) declares answers the document with the `httpApiStatus` annotation of its schema, 422 without one; any other failure is a 500. A view that throws while the server draws it answers 500 too, whatever `options.status` says: the document is blank and nobody may cache it, its script stays, and the browser tries to draw the screen. Put code that needs the browser in a `Page.ref` or an event handler. The same status answers the query endpoint, and a form action's declared `error` its refusal. A status outside 400 to 599 throws `InvalidDeclaration` where the schema is declared. A page's error view receives a wrapper.

```ts
class IssueNotFound extends Schema.TaggedError<IssueNotFound>()(
  "IssueNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 },
) {}

class IssueDetail extends Query.Service<IssueDetail>()("app/IssueDetail", {
  args: { id: Schema.String },
  success: Schema.Struct({ title: Schema.String }),
  error: IssueNotFound,
}) {}

const detail = Page.define({
  path: "/issues/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(IssueDetail, params),
  commit: "immediate",
  screens: {
    loading: ({ params }, ui) => ui.el("p", {}, "Opening " + params.id),
    error: ({ error }, ui) =>
      ui.el(
        "h1",
        {},
        Match.value(error).pipe(
          Match.when({ _tag: "LoadFailed", error: Match.instanceOf(IssueNotFound) }, () => "Issue not found"),
          Match.orElse(() => "Unable to open issue"),
        ),
      ),
  },
  view: (page, ui) => ui.el("h1", {}, page.data.title),
})
```

Page screens are direct callbacks and take precedence over the matching app fallback in `App.define({ screens: { error: Page.screen(...) } })`. They can use app services. A loading screen appears during an immediate navigation that needs data. It does not replace a page the server already drew: see [Choose a cache](#choose-a-cache). With the default `"when-ready"`, set `onLoadError: "destination"` to show a failed navigation at the destination.

In either error view, narrow `props.error._tag` before reading `props.error.error` on `LoadFailed`. `InvalidSearch` and `InvalidRouteParams` describe a bad address (400). A `LoadDefect` stays a server error (500). Keep private exception details out of HTML. For a site-wide policy, export `options.status` from `src/app.server.ts`. It receives router state and returns `Option.some(code)` to override a page or `Option.none()` to defer to it.

The annotation is Effect's own `httpApiStatus`: `HttpApiError.NotFound` and the other `HttpApiError` classes from `effect/http-api` answer with their status, and `HttpApiSchema.status(423)` annotates any schema. When one class answers with several statuses, declare a union with one member per status: `Schema.Union([MarketError.check(Schema.makeFilter((error) => error.status === 429)).annotate({ httpApiStatus: 429 }), MarketError.annotate({ httpApiStatus: 502 })])`. The first member a value is gives its status.

A loader that dies shows only "Something went wrong loading this page." on the screen. Its route and whole cause go to the browser console, and in `vp dev` the generated client also sends them to the terminal running Vite and to Vite's error overlay.

A page that is on screen and can no longer be drawn shows its error view too, with a `LoadDefect`: new data its view cannot draw, or a component that throws when a ref it follows changes. The error view takes the place of the whole page, layouts included; what they provided is released once nothing else uses it. `subscribe` on what `start` returns then gives a `Failed` screen. If the error view throws too, the app's own error view is drawn instead. The page does not come back by itself: call `retry`, or navigate. To lose only one part, catch the error where that part is drawn: see "Contain a part that may throw" in the `adeptus-interactions` skill.

## Access and route services

`guard` checks access before a route builds services or loads data. It receives the decoded `params` and `search`, plus `url`. Return `Effect.void` to continue, a typed failure to refuse, or `Route.redirect(href)` to redirect: a server answers it with 302, or with the status of `Route.redirectWith(301)(href)` (301, 302, 303, 307 or 308) for an address that has moved for good. Compose multiple checks with `Effect.gen`. A guard can use services from the app and its ancestors.

A page, index or layout can declare `provides` with one Layer or a factory that receives the decoded path parameters. Compose independent services with `Layer.mergeAll`. Use `Layer.provideMerge` to expose both a service and the dependency you supply to it.

```ts
const city = Route.define({
  id: "weather-city",
  params: Schema.Struct({ slug: CitySlug }),
  provides: ({ params }) => CityControls.layer(params.slug),
  query: ({ params }) => Route.query(CityWeatherQuery, params),
})
```

A layout shares its services across children. A page keeps its services while its route, session, parent scopes and decoded parameters match. In [Atmosphere](../../examples/weather/src/routes.ts), changing a forecast tab keeps the selected hour. Changing city creates fresh controls and keeps the shell's temperature unit. The guard runs again even when services are reused. Overlapping navigations to the same branch share the Layer used by their in-flight load. A pending action retains its services until it finishes, even if its page unmounts. A submission to an unmounted route gets its own instance.

The data cache has an independent lifetime. Include every input that changes a query result in its arguments. Recreating a Layer alone does not invalidate cached data.

The server builds route and `requestLayer` services per request, and `appLayer` services once per entry. A direct POST checks access through the action's owning route. An SSR response ships data, never service instances. Include any parameter that changes a query's result in its arguments so the cache can distinguish the answers.

For nested routes, `tree.href` checks the combined search fields of the layouts and the page. Reuse the same field codec when two levels declare the same name. Use `Route.redirect(tree.href(...))` when a redirect needs the parent layout's search fields.

## Enforce the practices with lint

`@adeptus/core/lint` holds lint rules for [Vite+](https://viteplus.dev). Each refuses a pattern the guides rule out, and its message names what to write instead, so an agent can correct its own code. The starters turn them on and check them with `npm run lint`. In an existing app, add them to `vite.config.ts` and run `npx vp lint src`:

```ts
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [adeptus()],
  lint: {
    jsPlugins: ["@adeptus/core/lint"],
    overrides: [{ files: ["src/**"], excludeFiles: ["src/**/*.test.ts"], rules: recommended }],
  },
})
```

`recommended` turns every rule on as an error, and an update of the framework can add rules to it. Their names start with `adeptus-app/`:

| Rule                    | Refuses                                                                                                          | Use instead                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `no-built-href`         | A link joined from strings, such as `"/trails/" + name`                                                          | `page.href`, `page.hrefSelf` or `app.href`                       |
| `no-browser-navigation` | `history.pushState`, `history.back` or writing `location.href`                                                   | The `Navigator` service, or `tools.navigate` in a ref            |
| `no-fetch-in-view`      | `fetch`, `EventSource` or `WebSocket` in a view, component or ref                                                | `load`, `query` or `resources`, or a service the page `provides` |
| `no-browser-in-loader`  | `window`, `document` or `localStorage` in a loader, query or guard                                               | The loader's `params`, `search` or `url`, or a page service      |
| `no-run-in-view`        | `Effect.runSync`, `runPromise` or `runFork` in a page or component                                               | Return the Effect                                                |
| `no-module-state`       | A module variable, `Map` or `Ref` that functions change                                                          | Component state, a `SubscriptionRef` service or `Query.define`   |
| `no-tag-chain`          | A chain of `_tag` checks on one value, or a `switch` over it                                                     | `Match.valueTags`                                                |
| `no-random-id`          | A control or element `id` from `Math.random`, `randomUUID` or a counter                                          | A fixed id, or one built from the row's props                    |
| `data-before-view`      | A `query` or `load` that takes `params` or `search`, written after the `head`, `actions` or `view` that reads it | Data first, so TypeScript infers `data`                          |

To allow an exception, add an override that turns the rule off for the files that need it. The rules read one file at a time, so a link or a request that a helper in another file builds passes. They use Oxlint's JavaScript plugins, which are in alpha. `@adeptus/ui/lint` adds the rules for controls and the DOM.

## Package entry points

| Import path                       | What it provides                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@adeptus/core`                   | Route definitions, typed router services, queries and sessions. `Query.fromHttpApi` adapts a generated `HttpApi` client call to a query; `Query.withFetchOptions` forwards cancellation and cache mode to FetchHttpClient |
| `@adeptus/core/web`               | Page definitions, browser mounting, hydration and transitions                                                                                                                                                             |
| `@adeptus/core/web/advanced`      | The outlet, views and services for building a web adapter                                                                                                                                                                 |
| `@adeptus/core/server`            | Server rendering, actions, the document shell and response headers                                                                                                                                                        |
| `@adeptus/core/server/http`       | `queryRoute` registers a query on Effect's HttpRouter. Compose routes with `Layer.mergeAll`.                                                                                                                              |
| `@adeptus/core/advanced`          | The `Loads` port, the store over it and the cache, HTTP freshness policies and renderer services                                                                                                                          |
| `@adeptus/core/cache`             | Cache layers including `memory`, `none`, Web Storage, `storage`, `over` and `atomic(indexedDB(name))`                                                                                                                     |
| `@adeptus/core/navigation`        | Browser and in-memory navigation implementations                                                                                                                                                                          |
| `@adeptus/core/renderer`          | The view renderer contract for implementing a renderer                                                                                                                                                                    |
| `@adeptus/core/renderer/template` | Template primitives and the default template renderer                                                                                                                                                                     |
| `@adeptus/core/node`              | `serve` for a built app on Node, and `dispatch`, `requestOf` and `send` for a Node host of your own                                                                                                                       |
| `@adeptus/core/worker`            | `createWorker` for a built app on a Worker runtime                                                                                                                                                                        |
| `@adeptus/core/lint`              | Lint rules for an application's code, and `recommended` to turn them on                                                                                                                                                   |
| `@adeptus/core/vite`              | Vite dev, preview and Node middleware hosts for HTTP routes and documents                                                                                                                                                 |

`@adeptus/core/internal` is what the framework's own packages and generated entries share, such as the wire format of the server payload. It is not public API: it changes in any release and the API reference leaves it out.

## Use Effect HTTP

Keep the data source in a `Query.Service`. A page and its server render both use `Route.query`. For a same-origin read, share a `Query.endpoint` between the browser and server. The browser uses `MyQuery.toLayer(endpoint.fetch)`. The server exposes only the queries registered on its HTTP router.

```ts
// src/app.server.ts
import { Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { queryRoute } from "@adeptus/core/server/http"
import { endpoint } from "./catalog"
import { reads } from "./catalog.server"

export const services = reads
export const routes = Layer.mergeAll(
  queryRoute(endpoint),
  HttpRouter.add("GET", "/api/health", HttpServerResponse.text("ok")),
)
```

For a regular query, export `queries` from `src/app.ts` and let the generated entry serve it. Use `queryRoute` when composing a query with Effect middleware or other HTTP routes. Register each query once. Export a single native Effect Layer as `routes` from `src/app.server.ts`, or pass it to `createServerEntry` in a custom entry. Adeptus builds the router once per entry and releases it on disposal. Read `appLayer` services and the current request's `services` (`requestLayer` in a custom entry) inside the handler. For example, pass `Effect.map(Reports, (reports) => HttpServerResponse.text(reports.title))` to `HttpRouter.add`. Reading `Reports` while building the route instead makes it a registration dependency, which you must supply with `Layer.provide`.

Exact query endpoints take priority. Then the HTTP router owns `/api` and `/_data`, including 404s. Export `apiPrefixes` alongside `routes` to select a different list, such as `["/api", "/live"]`. Paths include the prefix. The host also reserves its configured prefixes. Outside endpoint paths, documents and forms keep their usual handling. Resolve credentials inside the request with `CurrentRequest`. Authorize each endpoint independently of page guards.

For live updates, declare the success schema of a GET endpoint with Effect's `HttpApiSchema.StreamSse({ data: Update, keepAlive: "15 seconds" })` and return a `Stream` from its handler. Use `events` in place of `data` for named events with IDs. Read `request.headers["last-event-id"]` to resume. Effect encodes the stream and closes its scope on completion or cancellation. Set cache and proxy headers with HTTP middleware where needed. [Orbit](../../examples/orbit/src/live/feed.ts) shares a single telemetry source among readers.

An event GET can arrive cross-site or repeat on reconnect. The origin check for form actions does not protect it. Start work in an authorized form action, then authorize each subscription and only read its events on GET. See [the complete live events example](skills/adeptus-fullstack/references/live-events.md) for origin and host checks, a shared schema, a scoped EventSource service and a component that follows its state.

To serve the whole app from your own Effect HTTP server, with its middleware, take its documents, forms and query endpoints as routes: `ServerRouter.routes(app, { queries, actions, requestLayer })` registers each query at its path and every other address as the app's (a document for GET and HEAD, a form otherwise); routes of your own take the addresses they name. Each request needs a `DocumentShell`, a session and the view renderer, besides what the app reads:

```ts
import { Layer } from "effect"
import { HttpRouter } from "effect/http"
import { Session } from "@adeptus/core"
import { layer as templates } from "@adeptus/core/renderer/template"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"

const site = ServerRouter.routes(app, { queries, actions, requestLayer: () => Layer.empty }).pipe(
  HttpRouter.provideRequest(Layer.mergeAll(DocumentShell.layer(html), Session.anonymous, templates, reads)),
)
export const { handler, dispose } = HttpRouter.toWebHandler(Layer.mergeAll(site, api, HttpRouter.cors()))
```

`createServerEntry` dispatches to the same handlers without a router, as the plugin's hosts have already told documents from endpoints.

A query endpoint has no route, so no route guard runs for it. Authorize each read with `queryRoute(endpoint, { authorize })`, or with `authorizeQuery` for the `queries` of `createServerEntry` (exported in `options` from `src/app.server.ts`). It receives the `Request` and runs with the request's services before the arguments are decoded: a typed failure answers 403 and the query does not run. Check ownership of a record inside the query itself.

When an API already exists, call `Query.fromHttpApi(ctx, client.catalog.get({ params, responseMode: "decoded-and-response" }))` in the query fetcher. Map client failures to the query error schema. Use `freshness: "http"` to follow standard cache headers. A download can use a regular link to an `HttpRouter` or `HttpApiBuilder` endpoint.

With a recording journal, `Query.endpoint` and `Query.withFetchOptions` (including `Query.fromHttpApi`) can supply `fetchStatus` on the producing loader or resource read. It records the status exposed by a single instrumented Fetch attempt, including an HTTP error before decoding. A cache hit, nested query, aborted request without a response or multiple attempts supply no status for the outer read. This observation leaves freshness, request headers and cancellation unchanged.

`routerPlugin()` reserves `/api` and `/_data` before static assets, including paths ending in `.pdf` or `.json`. Set `apiPrefixes` to replace that list. A page under one of these prefixes would never render, so every host refuses to serve such an app with `PageUnderEndpoint`. Set `ssr: false` to serve documents through the Vite SPA fallback. The plugin retires services after their last response completes on reload or shutdown. Other hosts should call `dispose()` when shutting down.

## Inspect a mounted router

Install `@adeptus/devtools` and its peer `@adeptus/ui` for the browser panel. Import `Devtools` from `@adeptus/devtools`. Integrations that previously imported transport schemas through `Inspector` can use `BridgeProtocol` and `ChannelProtocol` from `@adeptus/devtools`. Each mount can use its own layer, even when two routers share route IDs. Closing a panel scope releases its inspection handles.

With the generated client, `adeptus({ devtools: { actions: true } })` enables local server timings. Select a **Server** action in **Timeline** and use **Isolate chain** to follow its refresh. `ServerActions.measure("database", effect)` adds a nested timer inside a handler. The timings are read from the spans of the action's stages, which an app's own tracer receives as well. A `src/entry.server.ts` of your own passes `actionTimings: import.meta.env.DEV` to `createServerEntry`. Timings contain only fixed phase names and numbers. Keep Vite on a trusted loopback address and use test data. Other DevTools features can expose application state. See [DevTools](../adeptus-devtools/README.md#follow-a-form-submission) for transport limits and replay.

For headless sessions, use `adeptus({ devtools: { headless: { token } } })` with a server-only token. Keep the token out of client code and variables prefixed with `VITE_`.

For a custom integration, add `devtoolsBridge()` from `@adeptus/devtools/vite` before `routerPlugin()` in Vite. The router plugin only installs SSR and data endpoints. Use `Devtools.layer({ root: "#view", bridge: import.meta.hot })` in development. The Agent tab shows the MCP endpoint. Call `list_tabs` first and pass the returned `tabId` to target a session. A single connected tab is selected automatically. `navigate` waits for the navigation to end and returns its outcome; other writes return once the tab has applied them. Vite prints the MCP URL; connect with `claude mcp add --transport http adeptus <url>`.

In a browser with WebMCP support, enable `Devtools.layer({ webMcp: true })` to offer `get_trace`, `get_chain`, `get_bottleneck` and `get_hydration_report` directly in that document. These read-only tools query the retained journal on demand. They hide URLs, replace cache keys with session-local aliases and omit event payloads and error details. Route and query names remain visible. Closing the layer removes the tools. Registration is off by default.

Use the `cursor` from `get_trace` for the next read of that tab. This includes browser measurements with `seq: 0` and separates delivery order from the router's time travel sequence. A truncated page indicates that the buffer rotated or was cleared. `get_bottleneck` measures the latest completed navigation through commit. Later resources remain in the trace.

The timeline marks the logical commit, the decision to adopt server HTML and the completed DOM adoption separately. Router phases use Effect spans and fiber IDs. A queue interval runs from scheduling a fiber until it starts executing. It can overlap other work and does not identify what occupied the browser thread. `get_trace` returns `trace.gaps` for complete navigation windows, including the first adoption. It counts concurrent intervals once and leaves time between visits out. `get_bottleneck` reports the longest router phase separately from loads and actions.

`ScreenIdentityRecorded` compares the screen IDs, routes and page keys at publication. A search change preserves a page, its local state, focus and scroll when the path, route, layouts and scopes stay compatible, even when the page's data is read from the query: the page is told its new data and `dataKey` through `onUpdate`. Evaluating a guard does not require a new screen. An immediate navigation can publish both a loading screen and its replacement. With hydration disabled, the client skips `HydrationDecided` entirely.

Custom history adapters using `@adeptus/core/navigation` should await `commit.render` to decide scroll behavior. Its result replaces the former `commit.inPlace` flag. Preserve scroll on `reused`, apply the destination's scroll policy on `replaced` and leave scrolling to the winning navigation on `superseded`.

Resource reads identify history, SSR, stream, cache, storage, shared work and the query producer. A `network` event measures one call to the query fetcher, which may use the browser cache or a custom transport. A streamed answer can be followed by a memory read of the adopted value. Resource timing samples omit arguments and return values.

An outlet event records the draw plan and the state changes that triggered it. The wire field `patches` counts template elements visited. Mutation records, listener changes and ref changes have separate counters. Zero mutation records can still involve work. A kept view can receive a state notification without a template update. Give a `Page.component` an optional `name` to identify it in the picker and redraw overlay. Time travel displays an inert DOM snapshot of a published state. It does not rerun component effects or reproduce canvas pixels, media playback or custom element behavior.

If you integrate a custom inspector, replace global `Inspect.enableInspection()` calls with `yield* Inspect.scopedInspection` from `@adeptus/core/renderer/template`. Provide `ScreenOverrides.context(session)` from `@adeptus/core/renderer/template` to the mounted application and read handles through the returned session. Outside an Effect scope, pair `Inspect.makeInspection()` with `session.dispose()`.

## Choose a cache

Each browser mount uses `Cache.memory` by default. A plain `load` stays fresh for 30 seconds. A query follows its HTTP policy or configured freshness. `Cache.memory` lets go of an entry nothing has read, shown or loaded for five minutes; `Cache.memoryWith({ idleTime: "1 minute" })` sets that time.

`Cache.none`, the server default, shares work in flight and keeps no values between independent reads. It tracks revisions, tags and dependencies so invalidation works the same way with every Layer. For example, expiring `list` also expires `list#summary` and any results derived from it. A page can opt into a separate snapshot for each history entry with `persist: true`, even with `Cache.none`. Back, Forward and reload can display that snapshot while refreshing. Ordinary reads never consult it. A response marked `no-store` also prevents downstream reuse, including in history.

```ts
import * as Cache from "@adeptus/core/cache"

const AppLive = WebRouter.layer(app, { root: "#view" }).pipe(
  Layer.provideMerge(WebRouter.platform({ cache: Cache.sessionStorage })),
)

const handle = ServerRouter.handler(app, { cache: Cache.memory })
```

`start(app, { cache })` takes the same option. On the server the cache is built anew for each request.

For concurrent tabs, pass `Cache.atomic(Cache.indexedDB("trail-cache"))` as the browser cache. Dedicate the database to Adeptus. A single transaction validates the revisions and commits the value and its dependencies. Text adapters such as `Cache.localStorage`, `Cache.storage(layer)` and `Cache.over(layer)` can lose a concurrent write. Use them where best-effort persistence is enough.

Adapter authors can use `store.mutations` to observe rejection separately from an atomic storage failure. For delayed hydration, reserve before fetching inside `Effect.scoped`. The reservation accepts a single `adopt` or `revoke` attempt. See the [adapter guide](https://adeptus.run/docs/extending#reservations).

On reload, history can supply a placeholder until a resource arrives in the HTML or stream. A fresh server answer satisfies that read. Its age includes time spent rendering and waiting for hydration. A resource shipped with `no-cache` or `staleTime: 0` answers the initial request once and stays stale for the next visit, unless it may not be drawn stale (`whenStale: "wait"` or `must-revalidate`): then it is read again. Within a finite stale-while-revalidate window the router can display the value while refreshing it. A `no-store` response cannot be retained in cache or history.

When the answer a document was drawn with can no longer be used as the browser starts (a query that waits, a `max-age` that passed with no `stale-while-revalidate`, a page a CDN kept), the router reads it again and keeps the server's page on screen meanwhile, with its title and what was typed. No view is mounted from the expired answer, so refs and component state start from the new one. Until the read ends, links work and controls handled by the view do nothing. A form with a declared action still runs it, but the page cannot show its progress, so a second click sends it again: make such an action safe to repeat. The new answer is drawn over the server's elements, reusing those that match. A read that fails shows the error screen. The router sets no deadline: give the query one with `Effect.timeout` if a read can hang.

Freshness controls reuse on reads. It does not poll the server. Invalidate affected keys after writes, or call `router.retryResource(key)` for an explicit refresh. Both can supersede a pending server answer without waiting for the stream to close.

## Size a streamed region

`ui.stream(resource, branches, { class: "panel-region" })` draws the active branch inside `<div data-router-region class="panel-region">`. The third argument sets attributes on the wrapper. In a flex or grid parent, that div is the item. You can also select it with `.sidebar > [data-router-region]`.

In a height-constrained flex column, use `.panel-region { flex: 1; min-height: 0; overflow-y: auto; }` to scroll the region. If the ready branch owns the scrollbar, [make the region a flex column too](skills/adeptus-fullstack/references/queries-and-streaming.md#scroll-inside-a-panel).

## Choose the first read of a deferred resource

Use `resources` only when the `loading` branch is sufficient without JavaScript. A streamed `ready` or `error` branch arrives in a `<template>` that a script inserts into the page. Even a query that resolves immediately can arrive this way.

A document sends its first byte only once the blocking data of its screen (`load` or `query` of each level) is loaded: until then its status (a redirect, a 404, a failure's 500) and its `<head>` are not known, so nothing is sent early that could be wrong. Keep blocking loaders fast, and move slow reads to `resources`: they stream after the first screen, which is sent as soon as the blocking data is here. `firstScreenTimeout` bounds the wait.

```ts
resources: ({ params }) => ({
  report: Route.query(Report, { id: params.id }),
  preview: Route.query(Preview, { id: params.id }, { delivery: "hydrate-no-store" }),
  local: Route.query(Local, {}, { delivery: "client" }),
})
```

In `resources`, the optional third argument sets the delivery policy for one deferred query. The `ResourceDelivery` schema defines the three string values accepted by `delivery`. Omitting the third argument is equivalent to passing `{ delivery: "auto" }`. The page still declares each region with `ui.stream`. A plain Effect in `load` without an SSR contract leaves the entire branch to the browser. Use `ssr: true` with `load.success` on the route to render that loader on the server.

- **`delivery: "auto"`** lets SSR stream the query's result when transferable. If the response says `no-store`, the server sends an omission signal without the data or a DOM patch. The browser can start its read as soon as the signal arrives and the client is ready. This can still run the query twice.
- **`delivery: "hydrate-no-store"`** explicitly permits a successful `no-store` response to reach the initial readers through the private document. Every encoded field can be read in the HTML. Only use this for data the viewer is authorized to receive. All server bindings of the same deferred key must opt in. They share the initial answer without writing it to the Store, durable storage or history. A second router, a later visit or an invalidation must obtain its own answer. A schema containing `Schema.Redacted` remains ineligible.
- **`delivery: "client"`** renders the loading branch on the server and skips argument encoding, the read and its reservation. The query service is only required on the client for this binding. A separate loader or resource using the same query can still request it independently.

These policies do not extend freshness. A cacheable result with `max-age=0, must-revalidate` can produce a patch and still require a new read at hydration. In DevTools, `LateEntrySettled.millis` measures the client's wait. `serverMillis` measures the server read. The intervals can overlap. A deliberate `omitted` result with reason `no-store` is expected. An encoding failure or an unanswered reservation at the end of the stream remains visible as an error.

## Script nonces for server-rendered documents

Pass `{ scriptNonce: true }` to `ServerRouter.handler(app, options)` to generate a fresh cryptographic nonce for each document request. The handler sets the `Content-Security-Policy` header to `script-src 'nonce-…'; object-src 'none'; base-uri 'none'` and attaches the nonce to the scripts it emits, including those sent later in the stream. Every document also gets `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` unless `headers` sets them. To refuse framing, return your own policy from `headers(request, nonce)` with `frame-ancestors 'none'` added to the default directives.

Add `nonce="__ROUTER_NONCE__"` to the client entry script in your trusted HTML template. If Vite generates the HTML, set `html.cspNonce` to `"__ROUTER_NONCE__"` in the build configuration. The router replaces the placeholder before inserting route HTML and data.

To use a nonce from server middleware, pass a `scriptNonce(request)` callback that returns a fresh, unpredictable value for each document. If you set a custom policy through `headers(request, nonce)`, use the same nonce in its script directive and preserve the document's `Cache-Control: private, no-store` header.
