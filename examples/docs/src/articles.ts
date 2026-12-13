import { groups } from "./article-model"
import { welcome } from "./welcome"
import { structure } from "./structure"
import { lifecycle } from "./lifecycle"
import { services } from "./services"
import { introduction } from "./introduction"
import { routing } from "./routing"
import { interfaces } from "./interfaces"
import { production } from "./production"
import { examples } from "./examples"
import type { Article } from "./article-model"

export type { Article } from "./article-model"

const chapters: ReadonlyArray<Article> = [
  welcome,
  ...introduction,
  structure,
  lifecycle,
  services,
  ...routing,
  ...interfaces,
  ...production,
  examples,
  {
    slug: "api-reference",
    title: "API reference",
    summary: "Find the imports for routes, pages, server rendering and the optional UI and DevTools packages.",
    group: "Reference",
    sections: [
      {
        id: "install-the-package",
        title: "Install the packages",
        body: "[Core](/downloads/adeptus-core-0.1.0.tgz) needs Effect 4.2.0 or a compatible 4.x version. Download the archive into your app and run the first command. Add [UI](/downloads/adeptus-ui-0.1.0.tgz) and [DevTools](/downloads/adeptus-devtools-0.1.0.tgz) with the second command if you need the inspector. The Vite entry points require Vite 8.",
        file: "Terminal",
        code: `npm install effect@4.2.0 ./adeptus-core-0.1.0.tgz
npm install -D ./adeptus-ui-0.1.0.tgz ./adeptus-devtools-0.1.0.tgz`,
      },
      {
        id: "core",
        title: "Routes and queries",
        body: "`Route.define` declares a route and `Route.tree` maps route values to paths. Use `Router.Service` to make a typed service for the tree. `Query.define` declares a reusable read and `Route.query` associates it with a loader or resource. `Session.anonymous` supplies a public app’s session identity.",
        file: "@adeptus/core",
        code: `import { Query, Route, Router, Session } from "@adeptus/core"
import type { DataOf, ParamsOf, SearchOf } from "@adeptus/core"`,
      },
      {
        id: "web",
        title: "Web pages and mounting",
        body: "`WebRouter.define` pairs a router with one page for each route ID. Use `Page.template` to render a route’s ready data, `Page.screen` for other screen states, and `Page.lazy` to load a view module on demand. `start` returns a Promise-based handle. Use `WebRouter.layer` with `WebRouter.platform` to compose the mount into an Effect application.",
        file: "@adeptus/core/web",
        code: `import { Motion, Page, start, WebRouter } from "@adeptus/core/web"`,
      },
      {
        id: "metadata",
        subsection: true,
        title: "Document metadata",
        body: "Add `head` beside `views` in a page definition. `Page.head` receives the data and decoded URL fields. Layout and page metadata compose from the outside in. Here is the detail entry for the [starter](/docs/quick-start).",
        file: "src/app.ts · pages.trail",
        code: `trail: {
  views: { ready: detail },
  head: Page.head(trail, ({ data }) => ({
    title: data + " · Trail notes",
    meta: [{ name: "description", content: data }],
  })),
}`,
      },
      {
        id: "cache",
        title: "Cache and session identity",
        body: "The default router retains no cache. Pass `cache: Cache.memory` to `start` to keep reads for the lifetime of the mount. `Cache.sessionStorage` and `Cache.localStorage` can survive a reload. See [Caching and invalidation](/docs/cache) before persisting data. Use `Session.fixed(id)` per server request or `Session.fromRef(ref)` to follow a changing browser identity. See [Sessions and config](/docs/sessions) for a worked example.",
        file: "@adeptus/core/cache",
        code: `import * as Cache from "@adeptus/core/cache"
import { Session } from "@adeptus/core"`,
      },
      {
        id: "server",
        title: "HTTP rendering",
        body: "`ServerRouter.handler` turns a web app into an Effect that handles a standard Request. `DocumentShell.layer` validates a marked HTML document. The handler defaults to 404 for an unknown route, 400 for an invalid address, and 500 for a failed load. Its `status` option can map a typed failure to a more specific status.",
        file: "@adeptus/core/server",
        code: `import { DocumentShell, ServerRouter } from "@adeptus/core/server"`,
      },
      {
        id: "http-contracts",
        subsection: true,
        title: "Query endpoints and server actions",
        body: "Use `Query.endpoint` to give one query a same-origin path and a browser fetcher. `queryRoute(endpoint)` registers it on Effect’s HttpRouter. Export `handleRequest` and `dispose` from `mount` beside your server render function. For writes, `FormAction.define` shares input, success, and error schemas. `ServerActions.bind` pairs the contract with a route, intent, and writer. `ServerActions.handler(tree, bindings)` dispatches POST requests to those writers. The browser transport reports connection and response-format failures as `FormRequestError`.",
        file: "HTTP contract imports",
        code: `import { FormAction, FormRequestError, Query } from "@adeptus/core"
import { ServerActions } from "@adeptus/core/server"
import { mount, queryRoute } from "@adeptus/core/server/http"
import { fromHttpApi, withFetchOptions } from "@adeptus/core/http"`,
      },
      {
        id: "renderers",
        title: "Custom renderers and navigation",
        body: "`@adeptus/core/renderer` exposes the view renderer contract, the `ViewRenderer` service. The bundled template implementation is available as `layer`. `WebRouter.platform` supplies it by default. Provide it alongside `DocumentShell` on the server. Use `@adeptus/core/navigation` for browser and in-memory history, `@adeptus/core/advanced` for the store and router services, and `@adeptus/core/web/advanced` for the lower-level outlet and web adapters.",
        file: "Adapter imports",
        code: `import { ViewRenderer } from "@adeptus/core/renderer"
import * as Templates from "@adeptus/core/renderer/template"
import { Outlet, Views } from "@adeptus/core/web/advanced"
import { Store } from "@adeptus/core/advanced"
import { layerMemory } from "@adeptus/core/navigation"`,
      },
      {
        id: "development",
        title: "Vite development server",
        body: "`startSsr({ root, port })` runs Vite middleware and delegates document requests to the named project’s `src/entry.server.ts`. It resolves to the actual port and a `close` function. Use `routerPlugin()` in Vite configuration to route requests in development and preview. See [Server rendering](/docs/server-rendering) for both entry modules.",
        file: "@adeptus/core/vite",
        code: `import { routerPlugin, startSsr } from "@adeptus/core/vite"`,
      },
      {
        id: "optional",
        title: "UI and DevTools",
        body: "Import a control by name or from its subpath. [Headless UI](/docs/ui) covers accessible controls and styling. [DevTools](/docs/devtools) explains how to mount the panel in development. Use `@adeptus/devtools/headless` to access recorded runs from scripts.",
        file: "Optional imports",
        code: `import { Switch } from "@adeptus/ui/switch"
import { Devtools } from "@adeptus/devtools"
import { devtoolsBridge } from "@adeptus/devtools/vite"`,
      },
    ],
  },
]

// The menu, search, and previous/next links share a single reading order.
export const articles = groups.flatMap((group) => chapters.filter((article) => article.group === group))
