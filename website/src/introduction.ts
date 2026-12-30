import { version } from "./version"
import type { Article } from "./article-model"
import source from "../../packages/create-adeptus/templates/src/app.ts?raw"
import test from "../../packages/create-adeptus/templates/src/app.test.ts?raw"
import types from "../../packages/create-adeptus/templates/tsconfig.json?raw"

export const introduction: ReadonlyArray<Article> = [
  {
    slug: "quick-start",
    project: "trail-notes",
    title: "Quick start",
    summary:
      "Create a two-page trail guide with server rendering, typed links, browser navigation and a navigation test. Both pages live in `src/app.ts`.",
    group: "Getting started",
    sections: [
      {
        id: "set-up",
        title: "Create a project",
        body: "Use npm and Node.js `^22.18.0 || ^24.11.0 || >=26.15.1`. The Cloudflare template requires `^22.23.0 || ^24.22.0 || ^26.15.1`. Run the generator in a terminal. It creates the folder, and `npm install` fetches `@adeptus/core`, Effect and Vite from npm. If you already have a Vite project, skip to [manual installation](/docs/quick-start#install-existing).",
        file: "Terminal",
        code: `npm create adeptus@latest trail-notes -- --template app
cd trail-notes
npm install
npm run dev`,
      },
      {
        id: "templates",
        subsection: true,
        title: "Choose a template",
        body: "Omit `--template` to choose interactively. Every template starts with the same two pages. The static template also exports `pagePaths` for prerendering. All four include the scripts `dev`, `typecheck`, `test`, `build` and `preview`. The guides on this site start from `app`. The equivalent direct command is `npx create-adeptus@latest trail-notes --template app`.",
        table: {
          headers: ["Template", "What `npm run build` produces"],
          rows: [
            [
              "`app`",
              "Server rendering and browser navigation on Node.js. `npm start` runs the built server. Includes DevTools, `@adeptus/ui` and the MCP endpoint in development.",
            ],
            [
              "`static`",
              "A home page, one HTML page per trail and a `404.html` in `dist/`. The generated pages ship without JavaScript by default. See [static hosts](/docs/deployment#static-hosts).",
            ],
            [
              "`spa`",
              "A browser-only app in `dist/` with DevTools and MCP in development. Point the host's navigation fallback at `index.html`.",
            ],
            [
              "`cloudflare`",
              "A Worker with static assets and a local DevTools bridge in development, deployed with the Cloudflare CLI (`npm run deploy`). See [Cloudflare Workers](/docs/deploy-targets#cloudflare).",
            ],
          ],
        },
      },
      {
        id: "run-locally",
        subsection: true,
        title: "Open the app",
        body: "Open the local URL Vite prints and click **Calima**. You'll land on `/trails/Calima` with the heading “Notes for Calima”. Reload the tab to confirm the URL stands on its own, then press your browser's Back button to return to the list.",
        note: "Try loading `/trails/Calima` with JavaScript disabled. The heading and link still work. With JavaScript enabled, browsers with the Navigation API follow the link without reloading the document.",
      },
      {
        id: "define-a-route",
        title: "Follow a URL through the app",
        body: "`Page.define` keeps the URL, loader, and view together. The home page calls `page.href(trail, { name })` to build a typed link for each trail. At `/trails/Calima`, the `trail` page decodes `params.name` and loads the heading. The view and the document title both read that string from `page.data`.\n\n`ssr: true` lets the server run this loader. `load.success` describes the public result sent to the browser so it can reuse the data during hydration. Keep private fields out of that result. The headings carry `data-router-focus`, so keyboard and screen reader users land on the new heading after each navigation. The `shell` layout draws `Progress` above both pages: a line at the top while a page loads, also after Back or a navigation from code, which mark no link. `Failure` says when such a navigation fails. `App.define` makes the app the plugin loads.",
        callout: {
          kind: "tip",
          body: 'Add `"La Cumbre"` to `trails` and save. The list grows, and the new link points to `/trails/La%20Cumbre`: `page.href` encodes the name for you.',
        },
        file: "src/app.ts",
        code: source.trim(),
      },
      {
        id: "add-an-outlet",
        subsection: true,
        title: "Use the Vite defaults",
        body: "The app starter registers `adeptus({ devtools: true })` in `vite.config.ts`. The plugin reads the `app` export in `src/app.ts`, generates the HTML shell and both entry modules, includes `src/style.css`, and builds the server and browser together. `devtools: true` adds the DevTools panel and its MCP endpoint during development only. The [plugin reference](/docs/vite-plugin) lists every option.",
        file: "vite.config.ts",
        code: `import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  plugins: [
    adeptus({ devtools: true }),
  ],
})`,
      },
      {
        id: "mount-the-app",
        subsection: true,
        title: "Customize the defaults",
        body: "The generated browser entry calls `start` on `#view` with hydration enabled and disposes the mount on hot reload. To take control of one entry, add `src/entry.client.ts` or `src/entry.server.ts` and restart Vite. The [server rendering guide](/docs/server-rendering#mark-the-document) shows a custom `index.html` and both entries.",
      },
      {
        id: "project-files",
        title: "What else the project contains",
        body: "Besides `src/app.ts`, the `app` template writes these files. `src/.adeptus/` is generated by `adeptus sync` and stays out of version control.",
        table: {
          headers: ["File", "What it is for"],
          rows: [
            ["`src/app.test.ts`", "A Vitest test that navigates the app in memory. Run it with `npm test`."],
            ["`src/server.test.ts`", "A Vitest test that renders a page on the server, in process."],
            [
              "`src/app.server.ts`",
              "Server-only services: `appLayer`, built once per server entry, and `services`, built for each request. See [the server entry](/docs/directory-structure#server-entry).",
            ],
            ["`src/style.css`", "A global stylesheet, included by the generated document."],
            [
              "`AGENTS.md`, `CLAUDE.md`",
              "Instructions for coding agents: the commands, the files and where the installed guides live. See [Connect your agent](/docs/agents).",
            ],
            ["`.mcp.json`", "Registers the DevTools MCP endpoint of the dev server for agents that read it."],
          ],
        },
      },
      {
        id: "first-test",
        subsection: true,
        title: "Run the navigation test",
        body: "`Testing.router(app)` from `@adeptus/core/testing` runs the router without a browser: in-memory history, no cache and nothing drawing the screens. The test navigates to a trail and reads the screen the router committed. [Testing](/docs/testing) shows how to hold a navigation with `TestClock` and check the HTML a request renders.",
        file: "src/app.test.ts",
        code: test.trim(),
      },
      {
        id: "build",
        title: "Check the production bundle",
        body: "Stop the dev server, check your types, and start the built app on Node. Open `http://127.0.0.1:3000/trails/Calima` directly. The server reads its browser assets from `dist/client` and runs the handler in `dist/server`. See [Build and deploy](/docs/deployment) for hosting, static HTML, and browser-only builds.",
        file: "Terminal",
        code: `npm run typecheck
npm test
npm run build
npm start`,
      },
      {
        id: "install-existing",
        title: "Manual installation",
        body: "In an existing Vite 8 project with ESM enabled, install the framework and Effect, copy `src/app.ts` from above, and add `adeptus()` to the plugins in `vite.config.ts`. Use the generated shell for a new app. If your project has an `index.html`, [configure the outlet and script](/docs/server-rendering#mark-the-document). The second command adds UI controls. The optional inspector requires that package too. Install the inspector with the third command and enable it with `devtools: true`. Install the Adeptus packages at the same exact version.",
        file: "Terminal",
        code: `npm install --save-exact @adeptus/core@${version} effect@~4.2.0
npm install --save-exact @adeptus/ui@${version}
npm install -D --save-exact @adeptus/devtools@${version}`,
      },
      {
        id: "dependencies",
        subsection: true,
        title: "Dependencies and scripts",
        body: "The production server needs `@adeptus/core` and `effect`. With server actions or server services, run `adeptus sync` before the type check so TypeScript sees the generated server entry: the starter's `typecheck` script is `adeptus sync && tsc --noEmit`. See [the CLI](/docs/vite-plugin#cli).",
        file: "src/app.server.ts",
        code: `import { Layer } from "effect"

// Server-only services. This module never reaches the browser.
// Built once per server entry. In Vite dev, old and new entries can overlap.
export const appLayer = Layer.empty
// Built for each request over appLayer: a Layer, or a function from the current
// Request to a Layer (a session, a client for the current user).
export const services = Layer.empty`,
      },
      {
        id: "typescript",
        subsection: true,
        title: "Configure TypeScript",
        body: "Keep `strict` enabled so TypeScript checks route parameters, search schemas, and page data. The starter includes `src/.adeptus/*.ts` so the generated server entry and the browser entry check are type-checked too.",
        file: "tsconfig.json",
        code: types.trim(),
      },
      {
        id: "offline",
        subsection: true,
        title: "Install the framework from archives",
        body: `To try a build of this site's version without fetching the framework from npm, download [core](/downloads/adeptus-core-${version}.tgz), [UI](/downloads/adeptus-ui-${version}.tgz) and [DevTools](/downloads/adeptus-devtools-${version}.tgz) into one folder and pass the core archive to the generator. It copies the three archives into the project. The generator, Effect, Vite and TypeScript still require npm access or a populated npm cache.`,
        file: "Terminal",
        code: `npm create adeptus@${version} trail-notes -- --template app --core ./adeptus-core-${version}.tgz`,
      },
      {
        id: "next-steps",
        title: "Next steps",
        body: "Rename `:name` to `:slug` in the `trail` path without touching `params` and run `npm run typecheck`. TypeScript catches the mismatch. Undo the edit when you're done.\n\nRead [Directory structure](/docs/directory-structure) to see how files grow with your app, start building a nested project editor in [Pages and URLs](/docs/routes), or jump into stateful views in [Components and state](/docs/components). Each walkthrough starts from a fresh `app` project.",
      },
    ],
  },
  {
    slug: "concepts",
    title: "How Adeptus works",
    summary:
      "A route declares what data a page needs, a loader returns an Effect that knows how to get it, and the router handles timing, cancellation, and rendering.",
    group: "Architecture",
    sections: [
      {
        id: "effect",
        title: "Read an Effect type",
        body: "If you're new to Effect, you only need one type signature to read almost any Adeptus loader: `Effect.Effect<A, E, R>`. It describes a piece of work that succeeds with `A`, can fail with a typed error `E`, and expects services `R` from its environment.\n\nThe important mental shift is that a loader returns a *description* of work rather than starting a Promise right away. Adeptus runs it during navigation, so if the user clicks somewhere else mid-flight, the router can interrupt the old work cleanly.\n\nUse `Effect.succeed` when you already have a value, and `Effect.gen` with `yield*` when you want to step through async work sequentially. Effect Schemas validate anything crossing a URL, HTTP, or hydration boundary. If you want to go deeper, the [Effect documentation](https://effect.website/docs/) covers the core library, and [Services and layers](/docs/services) shows how two pages share a service.",
        file: "A loader with no service requirements",
        code: `import { Effect } from "effect"

const title: Effect.Effect<string, never, never> =
  Effect.succeed("Trail notes")`,
      },
      {
        id: "lifecycle",
        title: "Trace a navigation",
        body: "When someone clicks a link, Adeptus matches the URL against the route tree and decodes any path and search parameters. An unknown path becomes `NotFound`; a known path with bad parameters becomes `Invalid`. If the route has a `guard`, it runs next and can redirect before any data is fetched.\n\nBy default, Adeptus waits for essential page data before updating the address bar so the user never flashes through a half-empty screen. If a page has a great loading state, you can opt into committing immediately instead. Secondary data can live in named `resources` that finish whenever they're ready. See the [request lifecycle](/docs/request-lifecycle) to watch this happen on this very site, or jump into [Navigation](/docs/navigation) and [Data loading](/docs/data-loading).",
      },
      {
        id: "two-apis",
        title: "Two ways to declare pages",
        body: "Adeptus has two authoring styles over the same router. Keep one style per app. `start`, `ServerRouter.handler`, `createServerEntry` and `Router.make({ routes: app.tree })` accept the result of either.",
        table: {
          headers: ["Style", "When to use it"],
          rows: [
            [
              "`Page.define` and `App.define` from `@adeptus/core/web`",
              "The default. A page declares its URL, data, actions, screens and view together, and `App.layout` nests pages. The starters, [Quick start](/docs/quick-start), [Directory structure](/docs/directory-structure), the project editor from [Pages and URLs](/docs/routes) to [Errors and loading](/docs/errors) and [Authentication](/docs/auth) use it.",
            ],
            [
              "`Route.define`, `Route.tree` and `Router.Service` from `@adeptus/core`, drawn with `WebRouter.define` and `Page.template`",
              "When the route contract must exist without its view: a routes module that a server, tests or another renderer import without the templates, or one route tree shared by several apps. [Route trees and WebRouter](/docs/route-tree) shows the project editor written this way.",
            ],
          ],
        },
        callout: {
          kind: "tip",
          body: "Everything a `Route.define` option does, `Page.define` accepts under the same name: `params`, `search`, `query`, `load`, `resources`, `guard`, `provides`, `commit`, `onLoadError`. A page's view, `head` and `screens` sit next to them.",
        },
      },
      {
        id: "boundaries",
        title: "Where does my code run?",
        body: "Keep pages, route definitions, schemas and views in shared modules that both the server and browser import. The table says where each piece runs. Database clients, secrets and private APIs belong in server-only modules: `src/app.server.ts`, `*.actions.server.ts`, `src/entry.server.ts` or any module ending in `.server.ts`. The plugin refuses to bundle them into the browser.",
        table: {
          headers: ["Code", "Where it runs"],
          rows: [
            [
              "A page or route `load`, `query` fetcher and `resources`",
              "On the server for the first document when the data has a public schema (`ssr: true` with `load.success`, or a `Route.query`). **In the browser for every later navigation**, and for the whole branch when a level has no public schema.",
            ],
            ["`guard`", "On the server for documents and form posts, and in the browser before each navigation."],
            [
              "A `Query.Service` implementation",
              "Where you provide it: on the server in `src/app.server.ts`, in the browser through its `Query.endpoint` (`queries` in `src/app.ts`) or `client.provide`.",
            ],
            ["Server action handlers (`ServerActions.forPage`)", "Only on the server. The browser posts the form."],
            [
              "An action's own `run` in the callback form of `actions`",
              "Only in the browser. See [optimistic actions](/docs/actions#attach-an-action).",
            ],
            [
              "The view, `head` and components",
              "On the server to render HTML, and in the browser to hydrate and redraw. `Page.ref` and `Page.elementResource` run only in the browser.",
            ],
          ],
        },
        callout: {
          kind: "warning",
          body: "A loader that reads a server-only service fails in the browser on the next client navigation. Put that read behind a `Query.Service` with a `Query.endpoint`, as [Effect HTTP](/docs/http) shows, and export the endpoint in `queries` from `src/app.ts`. The generated browser entry provides every endpoint in `queries`, and `export const client = { provide: layer }` adds browser services of your own.",
        },
      },
      {
        id: "render-modes",
        subsection: true,
        title: "Choose how the app is served",
        body: "The [starter](/docs/quick-start) renders on the server and hydrates in the browser. You can also [prerender public pages](/docs/deployment#static-hosts), [serve a browser-only app](/docs/deployment#spa), or [run on a Worker or another Fetch runtime](/docs/deploy-targets).",
      },
      {
        id: "other-frameworks",
        title: "Moving from another framework",
        body: "You don't have to rethink everything at once. Pick one real page you already know well, write down its URL, the data it needs, and which layout chrome should stay mounted across sibling clicks. That maps almost 1-to-1 to an Adeptus page, loader, and layout. Views are written with `ui.el(tag, attributes, ...children)` templates rather than JSX: plan to port the view layer separately from routing and data. See the [comparison](/docs/comparison) for what carries over and what does not.",
      },
      {
        id: "from-next",
        subsection: true,
        title: "Coming from Next.js",
        body: "Where the [Next.js App Router](https://nextjs.org/docs/app/getting-started/layouts-and-pages) uses folders like `app/trails/[name]/page.tsx`, Adeptus puts `/trails/:name` in `Page.define({ path })` with a `params` schema. Shared `layout.tsx` files map to `App.layout` with `ui.outlet()` (see [how layouts stay mounted](/docs/directory-structure#share-a-layout)). Server Components have no counterpart: a loader that must stay on the server is a `Query.Service` with an endpoint.",
      },
      {
        id: "from-react-router",
        subsection: true,
        title: "Coming from React Router",
        body: "If you're used to [route modules](https://reactrouter.com/start/framework/route-module), the mental model will feel familiar: move the data read into the page's `load` or `query`, read its result via `page.data`, and give each mutation a named intent bound through `ServerActions`. In React Router Framework Mode, a `loader` can run on the server or at build time. An Adeptus `load` runs in the browser on client navigations, like a `clientLoader`. Opt into server rendering for the initial request with `ssr: true` and a result schema. Keep server-only reads in a `Query.Service` exposed with `Query.endpoint`. You can narrow the default refresh after a write by declaring which queries go stale in [Actions and forms](/docs/actions).",
      },
      {
        id: "from-tanstack",
        subsection: true,
        title: "Coming from TanStack Router",
        body: "Your [search parameter validation](https://tanstack.com/router/latest/docs/guide/search-params) moves straight into the page's `search` schema. Build links with `page.href` or `app.href`, and include the search fields that affect the result in your query arguments. The browser keeps eligible answers [in memory](/docs/cache) across navigations. Freshness determines when a return visit needs another read.",
      },
    ],
  },
]
