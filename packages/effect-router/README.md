# Effect Router

Effect Router is a TypeScript router for Effect applications. Define routes and their data loaders once, render the first screen on the server, and hydrate its data in the browser. The application and the router share one installation of Effect.

The [documentation site](../../examples/docs/) is itself an Effect Router application. From the repository root, run `npm ci` and `npm run dev:docs` to serve the guides locally.

## Define a route and its page

The route loads a string. The route tree assigns it a URL, and the page template renders the loaded value as a heading.

```ts
import { Effect } from "effect"
import { Route, Router } from "effect-router"
import { Page, WebRouter } from "effect-router/web"

const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
const tree = Route.tree([{ path: "/", route: home }])
class AppRouter extends Router.Service<AppRouter>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: AppRouter,
  pages: {
    home: {
      views: {
        ready: Page.template(home, (page, { el }) => el("h1", {}, page.data)),
      },
    },
  },
})
```

## Package entry points

| Import path | What it provides |
| --- | --- |
| `effect-router` | Route definitions, typed router services, queries and sessions |
| `effect-router/web` | Page definitions, browser mounting, hydration and transitions |
| `effect-router/web/advanced` | The outlet, views and services for building a web adapter |
| `effect-router/server` | HTTP handlers for server rendering, queries and actions, plus the document shell and hydration payload |
| `effect-router/advanced` | The `Cache` and `Loads` ports, the store over them, HTTP freshness policies, navigation and renderer services |
| `effect-router/cache` | Caches that keep what the router reads: `memory`, `sessionStorage`, `localStorage`, `storage(kvLayer)` |
| `effect-router/navigation` | Browser and in-memory navigation implementations |
| `effect-router/renderer` | The view renderer contract for implementing a renderer |
| `effect-router/renderer/template` | Template primitives and the default template renderer |
| `effect-router/vite` | A Vite development server that handles server-rendered routes |

## Choose a cache

By default a router keeps nothing: every read loads, one load per key is shared, and an action's invalidations reload what the screen shows. To keep what is read, compose a Layer from `effect-router/cache`. The core entry points never import it.

```ts
import * as Cache from "effect-router/cache"

const AppLive = WebRouter.layer(app, { root: "#view" }).pipe(
  Layer.provideMerge(WebRouter.platform({ cache: Cache.sessionStorage })),
)

const handle = ServerRouter.handler(app, { cache: Cache.memory })
```

`start(app, { cache })` takes the same option. On the server the cache is built anew for each request.

## Build and install the package

From `packages/effect-router`, run `npm run build` to generate the ES modules and TypeScript declarations in `dist/`. The build uses the workspace's `vp pack` command. Run `npm pack` in the same directory to create the installable tarball.

In a separate application, install the tarball alongside Effect. Replace the path with the location of the file you just built.

```sh
npm install 'effect@^4.2.0' /path/to/effect-router-0.1.0.tgz
```

If you use the `effect-router/vite` entry point, install Vite 8 in that application as well.

## Script nonces for server-rendered documents

Pass `{ scriptNonce: true }` to `ServerRouter.handler(app, options)` to generate a fresh cryptographic nonce for each document request. The handler sets the `Content-Security-Policy` header to `script-src 'nonce-…'` and attaches the nonce to the scripts it emits, including those sent later in the stream.

Add `nonce="__ROUTER_NONCE__"` to the client entry script in your trusted HTML template. If Vite generates the HTML, set `html.cspNonce` to `"__ROUTER_NONCE__"` in the build configuration. The router replaces the placeholder before inserting route HTML and data.

To use a nonce from server middleware, pass a `scriptNonce(request)` callback that returns a fresh, unpredictable value for each document. If you set a custom policy through `headers(request, nonce)`, use the same nonce in its script directive and preserve the document's `Cache-Control: private, no-store` header.
