import { version } from "./version"
import { groups } from "./article-model"
import { welcome } from "./welcome"
import { structure } from "./structure"
import { architecture } from "./architecture"
import { lifecycle } from "./lifecycle"
import { services } from "./services"
import { introduction } from "./introduction"
import { routeTree, routing } from "./routing"
import { transitions } from "./transitions"
import { interfaces } from "./interfaces"
import { production } from "./production"
import { examples } from "./examples"
import {
  agents,
  auth,
  comparison,
  deployTargets,
  extending,
  performance,
  security,
  troubleshooting,
  versioning,
  vitePlugin,
} from "./guides"
import type { Article } from "./article-model"

export type { Article } from "./article-model"

const chapters: ReadonlyArray<Article> = [
  welcome,
  ...introduction,
  structure,
  ...architecture,
  lifecycle,
  services,
  extending,
  ...routing,
  transitions,
  routeTree,
  ...interfaces,
  ...production,
  auth,
  security,
  deployTargets,
  agents,
  performance,
  troubleshooting,
  examples,
  {
    slug: "api-reference",
    title: "Where imports live",
    summary:
      "Find the imports for common tasks in `@adeptus/core`, `@adeptus/ui` and `@adeptus/devtools`. Browse the [API reference](/api) for public TypeScript exports.",
    group: "Reference",
    sections: [
      {
        id: "install-the-package",
        title: "Install the packages",
        body: "`@adeptus/core` requires Effect 4.2 as a peer. Add `@adeptus/ui` for headless controls, and `@adeptus/devtools` with its peer `@adeptus/ui` for the live inspector. Install the Adeptus packages at the same exact version. The Vite adapters require Vite 8. To download the three libraries from this site, see [framework archives](/docs/quick-start#offline).",
        file: "Terminal",
        code: `npm install --save-exact @adeptus/core@${version} effect@~4.2.0
npm install --save-exact @adeptus/ui@${version}
npm install -D --save-exact @adeptus/devtools@${version}`,
      },
      {
        id: "core",
        title: "Routes and queries",
        body: "Everything you need to describe URLs, reusable queries, and session identity, all safe to import in shared modules.",
        table: {
          headers: ["Export", "What it does"],
          rows: [
            [
              "`Route.define`",
              "Declare a route with optional `params`, `search`, `query`, `load`, `resources`, `guard`, and `provides`.",
            ],
            ["`Route.tree`", "Attach routes and layouts to URL paths and get typed `match` and `href` helpers."],
            ["`Router.Service`", "Wrap a route tree in a typed Effect service tag."],
            [
              "`Query.define`",
              "Define a reusable, schema-checked read with optional `staleTime`, `whenStale`, and `tags`.",
            ],
            ["`Route.query`", "Connect a query and its arguments to a route's primary data or streamed resources."],
            ["`Session.anonymous`", "Default session identity layer for public apps."],
            [
              "`Journal`, `Inspector`, `Replay`",
              "Record structured router events, scrub time-travel snapshots, inject chaos rules, and export Vitest tests (`Replay.toVitest`).",
            ],
          ],
        },
        file: "@adeptus/core",
        code: `import { Inspector, Journal, Query, Replay, Route, Router, Session } from "@adeptus/core"
import type { DataOf, ParamsOf, SearchOf } from "@adeptus/core"`,
      },
      {
        id: "web",
        title: "Web pages and mounting",
        body: "Templates, components, View Transitions, built-in view services, and mounting helpers for browser apps.",
        table: {
          headers: ["Export", "What it does"],
          rows: [
            [
              "`Page.define` / `App.define`",
              "Declare a page with its path, data, metadata, and view, then group pages into an app.",
            ],
            [
              "`App.layout` / `ui.outlet()`",
              "Share a view across child pages and choose where to draw the active child.",
            ],
            ["`page.intent`", "Build a submit button's attributes from an action name declared on this page."],
            [
              "`WebRouter.define`",
              "Connect a router service to one page entry per route ID plus app-wide fallback screens.",
            ],
            [
              "`Page.template`",
              "Render a route's ready view with typed `page.data`, `page.params`, `page.search`, and `page.resources`.",
            ],
            ["`Page.component`", "Define a component with local `state`, service `uses`, and reactive `follows`."],
            [
              "`Page.ref` / `Page.elementResource`",
              "Attach Effect-scoped DOM behaviors and imperative third-party widget lifecycles in the browser.",
            ],
            [
              "`Page.screen` / `Page.lazy` / `Page.head`",
              "Fallback screens, code-split view modules, and composable document `<head>` metadata.",
            ],
            [
              "`Motion`",
              "View Transition presets (`fadeIn`, `fadeOut`, `slideIn`, `slideOut`, `named`) with automatic outlet scoping.",
            ],
            [
              "`Navigator` / `RouterStatus`",
              "Built-in view services: `nav.go(href)`, `nav.back`; `status.navigation`, `status.failure`, `status.link(href)`, `status.page`, `status.refresh`, `status.action(page, intent)` and `status.form(contract)`.",
            ],
            [
              "`start` / `WebRouter.layer`",
              "Mount the app into a root element with Promises (`start`) or compose it into an Effect app (`WebRouter.layer`).",
            ],
          ],
        },
        file: "@adeptus/core/web",
        code: `import { App, Motion, Navigator, Page, RouterStatus, start, WebRouter } from "@adeptus/core/web"`,
      },
      {
        id: "metadata",
        subsection: true,
        title: "Document metadata",
        body: "The [starter](/docs/quick-start) passes `head` directly to `Page.define`. In a `WebRouter.define` view table, put `Page.head` next to `views`. Layout and page metadata merge from the outside in.\n\nBoth callbacks receive a page tagged `Ready` with `data` or `Failed` with `error` (`LoadError<E>`). Both states expose `params`, `search`, `url`, `href` and `under`. On failure, return metadata for the error screen or `{}` to use the framework fallback.",
        file: 'WebRouter.define · pages["/trails/:name"]',
        code: `"/trails/:name": {
  views: { ready: detail },
  head: Page.head(trail, (page) => {
    if (page._tag === "Failed") return { title: "Trail unavailable" }
    return {
      title: page.data + " · Trail notes",
      meta: [{ name: "description", content: page.data }],
    }
  }),
}`,
      },
      {
        id: "cache",
        title: "Cache and session identity",
        body: "The browser uses `Cache.memory` for each mount. Choose `Cache.none` to share work in flight without retaining answers for later visits. Read [Caching and invalidation](/docs/cache) before persisting data across reloads. For signed-in apps, use `Session.fixed(id)` on the server and `Session.fromRef(ref)` in the browser to isolate accounts. See [Sessions and config](/docs/sessions).",
        file: "@adeptus/core/cache",
        code: `import * as Cache from "@adeptus/core/cache"
import { Session } from "@adeptus/core"`,
      },
      {
        id: "server",
        title: "HTTP rendering",
        body: "Server-side rendering uses Web `Request` and `Response`. Unknown routes return `404` and invalid addresses return `400`. A declared failure uses its schema's `httpApiStatus`, or `422` without one. Undeclared failures, defects and views that throw while the server draws them return `500`. The `status` callback can override a document's status, except for a view that threw.",
        table: {
          headers: ["Export", "What it does"],
          rows: [
            [
              "`ServerRouter.handler`",
              "Turn a `WebRouter` app into an Effect that handles a Web `Request` and streams HTML.",
            ],
            [
              "`DocumentShell.layer`",
              "Validate and provide an HTML shell with `<!--router-view-->` and `<!--router-tail-->`.",
            ],
            [
              "`ServerActions.bind`",
              "Connect a page's named form to a typed server writer. Pass the contract explicitly for custom client actions.",
            ],
            ["`ServerActions.handler`", "Dispatch incoming `POST` form requests to your bound server writers."],
            ["`queryRoute`", "Expose a `Query.endpoint` on Effect's `HttpRouter` for browser navigations."],
            ["`mount`", "Export `handleRequest` and `dispose` beside your server `render` function."],
          ],
        },
        file: "@adeptus/core/server",
        code: `import { DocumentShell, ServerRouter } from "@adeptus/core/server"`,
      },
      {
        id: "http-contracts",
        subsection: true,
        title: "Query endpoints and server actions",
        body: "Give a query a same-origin URL and browser fetcher with `Query.endpoint`, or call an existing Effect `HttpApi` from its fetcher with `Query.fromHttpApi`, then expose it through `queries`. For native Effect HTTP composition, export a `routes` Layer from `src/app.server.ts`. Use `queryRoute(endpoint)` to register a query on that router and `HttpApiSchema.StreamSse` for [live updates](/docs/http#live-events). For mutations, share input, success, and error schemas via `FormAction.define`, bind them on the server with `ServerActions.bind`, and dispatch POSTs with `ServerActions.handler(tree, bindings)`. Network or response-format failures in the browser surface as `FormRequestError`.",
        file: "HTTP contract imports",
        code: `import { FormAction, FormRequestError, Query } from "@adeptus/core"
import { ServerActions } from "@adeptus/core/server"
import { queryRoute } from "@adeptus/core/server/http"`,
      },
      {
        id: "renderers",
        title: "Custom renderers and navigation",
        body: "Adeptus keeps both history and view rendering behind Effect service ports. `@adeptus/core/navigation` exports `layerBrowser` (Navigation API) and `layerMemory` / `makeMemory` (in-memory driver for SSR, tests, and embedded hosts). `@adeptus/core/renderer` exposes the pluggable `ViewRenderer` service contract, with the bundled template engine in `@adeptus/core/renderer/template`.",
        file: "Adapter imports",
        code: `import { ViewRenderer } from "@adeptus/core/renderer"
import * as Templates from "@adeptus/core/renderer/template"
import { Outlet, Views } from "@adeptus/core/web/advanced"
import { Store } from "@adeptus/core/advanced"
import { layerBrowser, layerMemory, makeMemory } from "@adeptus/core/navigation"`,
      },
      {
        id: "development",
        title: "Vite development server",
        body: "`adeptus()` generates the document and entry points, then builds the client and server in one pass. See the [starter config](/docs/quick-start#add-an-outlet). For an existing build pipeline, `routerPlugin()` handles SSR routing in Vite dev and preview. If you're driving Vite programmatically (like a custom dev script), `startSsr({ root, port })` boots Vite middleware, delegates document requests to `src/entry.server.ts`, and resolves with the bound port and a `close` callback. See [Server rendering](/docs/server-rendering) for a complete setup.",
        file: "@adeptus/core/vite",
        code: `import { adeptus, routerPlugin, startSsr } from "@adeptus/core/vite"`,
      },
      {
        id: "optional",
        title: "UI and DevTools",
        body: "Import headless controls individually from `@adeptus/ui/<control>` (see [Headless UI](/docs/ui) for styling and the full primitive catalog). [DevTools](/docs/devtools) covers mounting the live inspector in dev mode, and `@adeptus/devtools/headless` lets Node scripts or tests capture traces without a browser.",
        file: "Optional imports",
        code: `import { Switch } from "@adeptus/ui/switch"
import { Devtools } from "@adeptus/devtools"
import { devtoolsBridge } from "@adeptus/devtools/vite"`,
      },
    ],
  },
  vitePlugin,
  comparison,
  versioning,
]

// The menu, search, and previous/next links share a single reading order.
export const articles = groups.flatMap((group) => chapters.filter((article) => article.group === group))
