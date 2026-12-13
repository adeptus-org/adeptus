import type { Article } from "./article-model"

const clientEntry = (http: boolean) => `import { NavigationUnsupported, start } from "@adeptus/core/web"
import { app } from "./app"${http ? '\nimport { Title, titleEndpoint } from "./title"' : ""}

const mounted = start(app, {
  root: "#view",
  hydrate: true,${http ? "\n  provide: Title.toLayer(titleEndpoint.fetch)," : ""}
})

mounted.catch((error: unknown) => {
  if (!(error instanceof NavigationUnsupported)) console.error(error)
})

if (import.meta.hot) {
  import.meta.hot.dispose(() =>
    mounted.then(running => running.dispose(), () => undefined)
  )
}`

const serverEntry = (http: boolean) => `import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import * as Templates from "@adeptus/core/renderer/template"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { app } from "./app"${
  http
    ? `
import { HttpRouter } from "effect/http"
import { mount, queryRoute } from "@adeptus/core/server/http"
import { Title, titleEndpoint } from "./title"

const reads = Title.toLayer(() => Effect.succeed("Trail notes"))
const routes = queryRoute(titleEndpoint).pipe(HttpRouter.provideRequest(reads))
export const { handleRequest, dispose } = mount(
  "/_data",
  HttpRouter.toWebHandler(routes),
)
`
    : "\n"
}
const handle = ServerRouter.handler(app, {
  scriptNonce: import.meta.env.PROD,${http ? "\n  requestLayer: () => reads," : ""}
})

export function render(request: Request, template: string) {
  const services = Layer.mergeAll(
    Session.anonymous,
    DocumentShell.layer(template),
    Templates.layer,
  )
  return Effect.runPromise(handle(request).pipe(Effect.provide(services)))
}`

export const production: ReadonlyArray<Article> = [
  {
    slug: "server-rendering",
    title: "Server rendering",
    summary: "Render a useful first screen, stream a slower trail report and let the browser take over navigation.",
    group: "Server and HTTP",
    sections: [
      {
        id: "make-data-serializable",
        title: "Choose what goes in the first response",
        body: "Use the quick start’s dependencies and folder structure in a fresh copy of the app. This guide replaces the app with two pages, `/` and `/map`. The home page needs a title before it can render. Define a query for it, then select it with the route’s `query` field.\n\nEvery field the success or error schema encodes can reach the browser, including fields the template never displays.",
        file: "src/title.ts",
        code: `import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"

export const Title = Query.define("trails/Title", {
  success: Schema.String,
  fetch: () => Effect.succeed("Trail notes"),
})`,
      },
      {
        id: "stream-a-resource",
        subsection: true,
        title: "Stream the trail report",
        body: "Place the report in `resources` so the visitor can open the map while it loads. The one-second delay gives you time to see the title appear before the report.",
        note: 'With the default `delivery: "auto"`, a `no-store` response tells the browser to start its own read. Choose `delivery: "client"` to skip the server read. Use `delivery: "hydrate-no-store"` only if every encoded field can safely appear in the private HTML. The initial readers share that response without saving it in cache or history.',
        file: "src/app.ts",
        code: `import { Effect, Schema } from "effect"
import { Query, Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { Title } from "./title"

const Report = Query.define("trails/Report", {
  success: Schema.String,
  fetch: () => Effect.succeed("Bridge open").pipe(Effect.delay("1 second")),
})

const home = Route.define({
  id: "home",
  query: () => Route.query(Title, {}),
  resources: () => ({ report: Route.query(Report, {}) }),
})
const map = Route.define({ id: "map" })
const tree = Route.tree([
  { path: "/", route: home },
  { path: "/map", route: map },
])
class Trails extends Router.Service<Trails>()("trails/Router", tree) {}

const notes = Page.template(home, (page, ui) =>
  ui.el("article", {},
    ui.el("h1", {}, page.data),
    ui.el("a", { href: tree.href(map) }, "Open map"),
    ui.stream(page.resources.report, {
      loading: () => ui.el("p", { role: "status" }, "Checking trail…"),
      ready: report => ui.el("p", {}, report),
      error: () => ui.el("p", { role: "alert" }, "Report unavailable"),
    }),
  )
)

const trailMap = Page.template(map, (_, { el }) =>
  el("article", {},
    el("h1", {}, "Trail map"),
    el("a", { href: tree.href(home) }, "Back to notes"),
  )
)

export const app = WebRouter.define({
  router: Trails,
  pages: {
    home: { views: { ready: notes } },
    map: { views: { ready: trailMap } },
  },
})`,
      },
      {
        id: "public-effect-loader",
        subsection: true,
        title: "Check every matched layout",
        body: "Each level needs a query loader, no loader, or a plain Effect loader with both `ssr: true` and `dataSchema`. Use `errorSchema` to share declared failures too. A missing public contract or a redacted codec at any level leaves the branch for the client to load. The server still runs guards first. A redirect returns HTTP 302.",
      },
      {
        id: "mark-the-document",
        title: "Connect the document and the app",
        body: "Keep one `<!--router-view-->` inside the outlet and one `<!--router-tail-->` after it. Adeptus inserts the rendered view at the first marker and the hydration payload and stream support at the second. The async module can start before the report arrives.",
        file: "index.html",
        code: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Trail notes</title>
  </head>
  <body>
    <main id="view" tabindex="-1"><!--router-view--></main>
    <script type="module" async src="/src/entry.client.ts"></script>
    <!--router-tail-->
  </body>
</html>`,
      },
      {
        id: "handle-a-request",
        subsection: true,
        title: "Render a request",
        body: "The handler creates a router and store for each request. Supply an anonymous session for this public page, the current HTML shell and the template renderer. For a signed-in application, supply the request’s identity and data services through `requestLayer`. That layer stays alive while the body streams.",
        file: "src/entry.server.ts",
        code: serverEntry(false),
      },
      {
        id: "hydrate-the-client",
        subsection: true,
        title: "Hydrate the existing document",
        body: "With `hydrate: true`, the browser can adopt the HTML and the query answers sent by the server. In a browser without the Navigation API, the links still request complete documents. The cleanup hook releases the old mount on a hot update.",
        file: "src/entry.client.ts",
        code: clientEntry(false),
      },
      {
        id: "serve-locally",
        title: "Enable server rendering in Vite",
        body: "Use the project’s Vite 8 and Vite+ installation. The plugin loads `src/entry.server.ts` for document requests during development and uses the built server entry during preview. The nonce placeholder in the production build pairs with `scriptNonce` in the handler. Adeptus generates a fresh value for each document and sets the script policy.",
        file: "vite.config.ts",
        code: `import { defineConfig } from "vite-plus"
import { routerPlugin } from "@adeptus/core/vite"

export default defineConfig(({ command, isSsrBuild }) => ({
  html: { cspNonce: command === "build" ? "__ROUTER_NONCE__" : undefined },
  build: { outDir: isSsrBuild ? "dist/server" : "dist/client" },
  plugins: [routerPlugin()],
}))`,
      },
      {
        id: "watch-the-stream",
        subsection: true,
        title: "Inspect the first and last bytes",
        body: "Start the server and run the second command in another terminal. Look for “Trail notes” and “Checking trail…” before “Bridge open”. With JavaScript disabled the heading and links still work. The late patch requires scripting, so keep essential information in the initial screen. The default `streamTimeout` is 60 seconds. The browser loads unfinished resources after the stream closes.",
        file: "Terminal",
        code: `npm exec -- vp dev --port 5174 --strictPort

curl -NsS http://localhost:5174/`,
      },
    ],
  },
  {
    slug: "http",
    title: "Effect HTTP",
    summary: "Use one query for server rendering and browser navigation while keeping the data source on the server.",
    group: "Server and HTTP",
    sections: [
      {
        id: "share-a-contract",
        title: "Share the query contract",
        body: "Start with the two-page example in Server rendering. Replace the three files below and leave `src/app.ts` unchanged. The title now comes from a `Query.Service`. Both environments know the argument, result and error types. Only the server needs to know how to read the title.",
        file: "src/title.ts",
        code: `import { Schema } from "effect"
import { Query } from "@adeptus/core"

export class Title extends Query.Service<Title>()("trails/Title", {
  success: Schema.String,
  error: Schema.String,
}) {}

export const titleEndpoint = Query.endpoint(Title, {
  path: "/_data/title",
  onTransportError: () => "Could not read the trail title",
})`,
      },
      {
        id: "mount-the-query",
        subsection: true,
        title: "Mount a read on the server",
        body: "Replace the constant in `reads` with your database call when ready. The server renderer calls this layer directly. Later GET requests reach it through `queryRoute`, with a separate store for each request. The mount leaves the prefix on the URL, so the endpoint declares the full path. It returns `undefined` for unrelated paths, allowing the document handler to continue.",
        file: "src/entry.server.ts",
        code: serverEntry(true),
      },
      {
        id: "connect-the-browser",
        subsection: true,
        title: "Supply the browser implementation",
        body: "The endpoint fetcher encodes arguments as JSON in the `args` search parameter, uses same-origin credentials and decodes the response. Keep credentials and sensitive data out of query arguments. Authorize each private read on the server. A page guard cannot prevent a direct endpoint request.",
        file: "src/entry.client.ts",
        code: clientEntry(true),
      },
      {
        id: "verify-the-endpoint",
        title: "Check the request boundary",
        body: "Restart the dev server on port 5174. The first response should contain the JSON string “Trail notes”. Missing arguments produce HTTP 400. An unregistered path under the mount returns 404. To see a real browser request, open `/map` directly and click Back to notes with the Network panel open.",
        file: "Terminal",
        code: `curl -i 'http://localhost:5174/_data/title?args=%7B%7D'
curl -i http://localhost:5174/_data/title
curl -i http://localhost:5174/_data/missing`,
      },
      {
        id: "endpoint-errors",
        subsection: true,
        title: "Map failures and paths explicitly",
        body: "An endpoint path must be static and same-origin. The plugin reserves `/api` and `/_data` before looking for static files. Setting `apiPrefixes` replaces both defaults. A declared query failure returns 422 unless you pass a `status` function to `queryRoute`. Transport failures, including responses that fail to decode, go through `onTransportError`. The adapter accepts GET and HEAD. Route mutations through a separate action handler.",
      },
      {
        id: "existing-api",
        title: "Connect an existing HttpApi",
        body: 'If you already have a generated Effect client, use `fromHttpApi` from `@adeptus/core/http` inside the query fetcher. Pass the query context and a client call with `responseMode: "decoded-and-response"`. This forwards cancellation and lets the query inspect response freshness. Use `freshness: "http"` for HTTP caching rules. For a direct FetchHttpClient call, use `withFetchOptions(ctx, call)` and record the headers with `ctx.respond(new Headers(response.headers))`.',
      },
    ],
  },
  {
    slug: "sessions",
    title: "Sessions and config",
    summary:
      "Give the server and browser the same public identity, then change accounts without reusing the previous account’s data.",
    group: "Server and HTTP",
    sections: [
      {
        id: "public-settings",
        title: "Configure a signed-in app",
        body: "Start with a fresh copy of the [server-rendered trail app](/docs/server-rendering). Keep its app, title query, HTML and Vite configuration. Add a shared schema for a public display setting and an opaque identity. This example uses a fixed demo account. Your login system supplies the real identity.\n\nThe browser can read everything in the configuration. Keep tokens, session cookies and private account fields on the server.",
        file: "src/config.ts",
        code: `import { Schema } from "effect"
import { PublicConfig } from "@adeptus/core/web"

export class TrailConfig extends PublicConfig.Service<TrailConfig>()(
  "trails/Config",
  Schema.Struct({
    identity: Schema.String,
    units: Schema.Literals(["km", "mi"]),
  }),
) {}`,
      },
      {
        id: "request-session",
        subsection: true,
        title: "Set identity for one request",
        body: "Replace the server entry. The config sends a public identifier to the browser. `Session.fixed` tells the server renderer whose data it has. In a private app, derive this value from the authenticated request and include the tenant when accounts span organizations. Check access for each query and write in your own backend.",
        file: "src/entry.server.ts",
        code: `import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import * as Templates from "@adeptus/core/renderer/template"
import { app } from "./app"
import { TrailConfig } from "./config"

export function render(request: Request, template: string) {
  const identity = "demo/traveler"
  const handle = ServerRouter.handler(app, {
    scriptNonce: import.meta.env.PROD,
    config: TrailConfig.encode({ identity, units: "km" }),
    requestLayer: () => Layer.merge(Session.fixed(identity), Templates.layer),
  })
  return Effect.runPromise(
    handle(request).pipe(Effect.provide(DocumentShell.layer(template))),
    { signal: request.signal },
  )
}`,
      },
      {
        id: "browser-session",
        subsection: true,
        title: "Follow account changes",
        body: "Read the settings before mounting. The initial identity must agree with the document for the router to adopt its session data. Connect `changeAccount` to your host’s account-change callback after the server confirms the switch. The empty string denotes the anonymous session.\n\nA change interrupts pending loads and partitions cached data and history by identity. It does not perform login or sign-out. A browser refresh starts from the identity sent by the server again.",
        file: "src/entry.client.ts",
        code: `import { Effect, SubscriptionRef } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { PublicConfig, start } from "@adeptus/core/web"
import { app } from "./app"
import { TrailConfig } from "./config"

const config = Effect.runSync(PublicConfig.read(TrailConfig))
document.documentElement.dataset.units = config.units
const current = Effect.runSync(SubscriptionRef.make(config.identity))

const running = await start(app, {
  root: "#view",
  hydrate: true,
  cache: Cache.memory,
  session: Session.fromRef(current),
})

export const changeAccount = (identity: string) =>
  Effect.runPromise(SubscriptionRef.set(current, identity))

if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "verify-the-boundary",
        title: "Check the boundary",
        body: 'Start `npm run dev` and inspect the document element. It should have `data-units="km"`. Change the server setting to `mi` and reload. For a missing or malformed payload, `PublicConfig.read` fails with `InvalidPublicConfig`. Use `TrailConfig.layer` with explicit values in a client-only test.\n\nFor a worked example with two accounts, `scripts/adoption-pilot/pilot.test.ts` covers denied reads, form validation and a response that arrives after the account changes. Run it from the checkout via `npm run qa:package`.',
      },
    ],
  },
  {
    slug: "deployment",
    title: "Build and deploy",
    summary:
      "Build both halves of an SSR app, serve the output on Node and choose when to prerender static pages instead.",
    group: "Development",
    sections: [
      {
        id: "build-both-entries",
        title: "Build the browser and server entries",
        body: "Use the Vite configuration and ESM app from Server rendering. Run these commands from the app root. The first build writes the HTML shell and browser assets in `dist/client`. The second generates `dist/server/entry.server.js`. Preview loads both. Visit `/map` directly, then follow the link home.",
        file: "Terminal",
        code: `npm exec -- vp build
npm exec -- vp build --ssr src/entry.server.ts
npm exec -- vp preview --port 4174 --strictPort`,
      },
      {
        id: "host-node",
        subsection: true,
        title: "Serve the built app on Node",
        body: "This Node 24 example handles the trail app’s generated JavaScript and CSS, documents and optional HTTP endpoint. It serves only files listed in the build directory. For a larger app, serve assets from a static host with the correct content types. Keep `@adeptus/core`, `effect` and the Vite 8 peer installed at runtime because this adapter imports `@adeptus/core/vite`.",
        file: "server.mjs",
        code: `import { readdir, readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { dispatch, requestOf, send } from "@adeptus/core/vite"
import * as entry from "./dist/server/entry.server.js"

const shell = await readFile("dist/client/index.html", "utf8")
const assets = new Map()
for (const file of await readdir("dist/client/assets")) {
  if (!file.endsWith(".js") && !file.endsWith(".css")) continue
  const type = file.endsWith(".js") ? "text/javascript" : "text/css"
  const bytes = await readFile("dist/client/assets/" + file)
  assets.set("/assets/" + file, () =>
    new Response(bytes, { headers: { "content-type": type } }))
}

const port = Number(process.env.PORT ?? 3000)
const origin = new URL(process.env.ORIGIN ?? "http://localhost:" + port).origin
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url ?? "/", origin)
    if (url.origin !== origin) return outgoing.writeHead(400).end()
    const request = requestOf(incoming, outgoing, url)
    const asset = assets.get(url.pathname)
    const response = asset && ["GET", "HEAD"].includes(request.method)
      ? asset()
      : await dispatch(request, entry, async () => shell)
    await send(response, outgoing, request.signal)
  } catch (error) {
    if (outgoing.destroyed) return
    console.error(error)
    if (outgoing.headersSent) return outgoing.destroy()
    outgoing.writeHead(500).end("Internal Server Error")
  }
})

server.listen(port)
process.once("SIGTERM", () => server.close(() => entry.dispose?.()))`,
      },
      {
        id: "release",
        subsection: true,
        title: "Check a release locally",
        body: "Run `node server.mjs` from the app root. Ship `server.mjs`, both build directories and the installed runtime dependencies together. For a hosted service, set `ORIGIN` to its public origin and `PORT` to its listening port. Preserve the response status, headers and streaming body through your proxy. Keep the raw shell and server bundle outside the public asset directory.",
        file: "Terminal",
        code: `curl -iN http://localhost:3000/
curl -i http://localhost:3000/map
curl -i http://localhost:3000/missing`,
      },
      {
        id: "static-hosts",
        title: "Publish static documents",
        body: "For a finite set of public pages, render each path at build time, check the status and write the HTML to a separate output directory. Copy the assets and configure a true 404 response for missing paths. Per-request sessions, actions, dynamic nonces and HTTP endpoints require a runtime. This documentation site is a working static example. Inspect `examples/docs/prerender.mjs` and run these commands from the checkout.",
        file: "Terminal",
        code: `npm run build:docs
npm run preview:docs`,
      },
      {
        id: "spa",
        title: "Choose a browser-only build",
        body: "If the browser loads every page, use `start` without hydration and serve the client build with an HTML fallback for document routes. A pure SPA can omit the router plugin. If the development server still handles APIs, use `routerPlugin({ ssr: false })`. In production, send API paths and assets to their own handlers before the fallback. A JSON request that receives the shell usually points to a routing mistake.",
      },
    ],
  },
  {
    slug: "testing",
    title: "Testing and debugging",
    summary: "Test URL matching, inspect a streamed response in memory and isolate browser or hosting failures.",
    group: "Development",
    sections: [
      {
        id: "test-urls",
        title: "Test URLs without loading data",
        body: "Use the app from Server rendering and create these files in a new `test` directory. The route tree decodes a URL without running guards or loading data. Use `Effect.runPromise` so the test also works with asynchronous codecs. For a route with typed parameters, also test an invalid value and assert the `Invalid` result.",
        file: "test/routes.test.ts",
        code: `import { Effect } from "effect"
import { expect, test } from "vite-plus/test"
import { app } from "../src/app"

const match = (path: string) =>
  Effect.runPromise(app.tree.match(new URL(path, "https://trails.test")))

test("the map has a direct URL", async () => {
  expect(await match("/map")).toMatchObject({
    _tag: "Matched",
    routeId: "map",
  })
  expect(await match("/unknown")).toMatchObject({ _tag: "NotFound" })
})`,
      },
      {
        id: "test-ssr",
        title: "Check the actual HTML response",
        body: "Call the server entry with a Web Request and the same shell as development. The test reads the response to completion, so it sees both the initial page and the delayed report. Always consume or cancel a streamed body to release the request’s services.",
        file: "test/render.test.ts",
        code: `import { readFile } from "node:fs/promises"
import { expect, test } from "vite-plus/test"
import { render } from "../src/entry.server"

const shell = await readFile("index.html", "utf8")
const request = (path: string) => new Request("https://trails.test" + path)

test("the heading precedes the streamed report", async () => {
  const response = await render(request("/"), shell)
  expect(response.status).toBe(200)
  const html = await response.text()
  expect(html).toContain("<h1>Trail notes</h1>")
  expect(html).toContain("Checking trail…")
  expect(html.indexOf("Bridge open")).toBeGreaterThan(
    html.indexOf("Checking trail…")
  )
})

test("unknown paths send a real 404", async () => {
  const response = await render(request("/unknown"), shell)
  await response.body?.cancel()
  expect(response.status).toBe(404)
})`,
      },
      {
        id: "run-tests",
        subsection: true,
        title: "Run the checks",
        body: "Run from the application root. Include `test` in your TypeScript project alongside `src` and `vite.config.ts` so the type check covers both test files. The tests use Vite+ in Node and do not open a port. The render test checks the order of content in the complete response. Use the streaming check in Server rendering to see whether your host delivers the first part early.",
        file: "Terminal",
        code: `npm exec -- tsc --noEmit
npm exec -- vp test run`,
      },
      {
        id: "check-hydration",
        title: "Check the app in a browser",
        body: "Open `/map` directly with JavaScript disabled and confirm that the heading and link work. Re-enable JavaScript, reload, then follow Back to notes and use the browser’s Back button. In a supported browser, client navigation should keep the document. To check the HTTP version, inspect the Network panel for a title GET on client navigation and compare it with the first document request to `/`.",
      },
      {
        id: "diagnose-startup",
        subsection: true,
        title: "Diagnose an empty outlet",
        body: "For `RootNotFound`, compare the selector passed to `start` with the outlet ID. For `InvalidShell`, check that the built HTML still contains each marker exactly once and in order. For `InvalidPages`, compare the route IDs with the keys in `pages`. If a refresh works locally but returns 404 after deployment, check whether your host forwards direct document requests to the renderer.",
      },
      {
        id: "diagnose-streaming",
        subsection: true,
        title: "Diagnose a stalled report",
        body: "Inspect the raw HTTP body first. If the first bytes wait for the report, check for proxy buffering or a host that reads the whole response before sending it. If the report arrives but the page stays pending, check the browser console for blocked scripts and compare the nonce in the response header with the scripts in the HTML. Also verify that the server and browser bundles came from the same build.",
      },
    ],
  },
]
