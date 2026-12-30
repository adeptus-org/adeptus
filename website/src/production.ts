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

const serverEntry = `import { Effect, Layer } from "effect"
import { Session } from "@adeptus/core"
import * as Templates from "@adeptus/core/renderer/template"
import { DocumentShell, ServerRouter } from "@adeptus/core/server"
import { app } from "./app"

const handle = ServerRouter.handler(app, {
  scriptNonce: import.meta.env.PROD,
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
    project: "trail-server",
    title: "Server rendering",
    summary:
      "Send complete HTML on the first request, stream a slower trail report as it finishes, and hand off seamlessly to browser navigation.",
    group: "Server and HTTP",
    sections: [
      {
        id: "make-data-serializable",
        title: "Choose what goes in the first response",
        body: "The [Quick start](/docs/quick-start) already renders on the server. Use a fresh copy to try streaming a slower query. We’ll replace its pages with `/` and `/map`. The home page needs a title before it can paint, so we declare a `Title` query and attach it to the route.\n\nKeep one security rule in mind: anything encoded by a query's success or error schema gets serialized into the HTML for hydration, even fields your template never renders.",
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
        body: "Now add a slower `Report` query under `resources`. Because it's a resource rather than the primary `query`, the server flushes the heading and map link right away and streams the report a second later once it resolves.\n\n`ui.stream` draws each branch inside a `<div data-router-region>`. The third argument sets attributes on that wrapper, which is the flex or grid item. In a height-constrained flex column, use `.report-region { flex: 1; min-height: 0; overflow-y: auto; }` to scroll the report instead of the whole page. If a child needs its own scrollbar, give the wrapper `display: flex; flex-direction: column` instead of `overflow-y: auto`, then put `flex: 1; min-height: 0; overflow-y: auto` on the child.",
        table: {
          headers: ["Delivery mode", "How the server and browser handle it"],
          rows: [
            [
              '`"auto"` (default)',
              "Streams on the server and hydrates in the browser; if the response says `no-store`, the browser fetches its own copy.",
            ],
            ['`"client"`', "Skips the server read entirely and loads the resource in the browser."],
            [
              '`"hydrate-no-store"`',
              "Embeds a `no-store` answer in the initial private HTML for the first render without saving it in cache or history.",
            ],
          ],
        },
        callout: {
          kind: "warning",
          body: 'Only use `delivery: "hydrate-no-store"` when every field in the encoded schema is safe to embed in the private HTML response.',
        },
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
  query: () => Route.query(Title, {}),
  resources: () => ({ report: Route.query(Report, {}) }),
})
const map = Route.define({})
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
    }, { class: "report-region" }),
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
    "/": { views: { ready: notes } },
    "/map": { views: { ready: trailMap } },
  },
})`,
      },
      {
        id: "public-effect-loader",
        subsection: true,
        title: "Check every matched layout",
        body: "Pages and layouts with a `query` or no loader render on the server by default. For a plain Effect, use `ssr: true` and `load: { run, success, error }`. Cover all typed failures except redirects with `error`. A query supplies both codecs automatically. If any level sets `ssr: false`, lacks a public contract or uses a redacted codec, Adeptus hands the whole matched branch off to the browser. Guards still run on the server, and redirects return HTTP 302 by default.",
      },
      {
        id: "mark-the-document",
        title: "Connect the document and the app",
        body: "The generated document and entries already support streaming. To try them, [inspect the response](/docs/server-rendering#watch-the-stream) now. The next three sections show how to customize them for the Effect HTTP tutorial.\n\nCreate `index.html` with one `<!--router-view-->` inside the outlet and one `<!--router-tail-->` after it. The first slot receives HTML and the second receives hydration data and streaming patches. Point the async script at `/src/entry.client.ts` for the custom browser entry below. To keep the generated entry, use `/__adeptus/client.js` instead.",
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
        body: "Create `src/entry.server.ts`. Each incoming request gets its own isolated router and store. For a public site, `Session.anonymous` is all you need alongside `DocumentShell.layer` and `Templates.layer`. In an authenticated app, supply the user's session and request-scoped services via `requestLayer`. Adeptus keeps that layer alive until the streamed body finishes.",
        file: "src/entry.server.ts",
        code: serverEntry,
      },
      {
        id: "hydrate-the-client",
        subsection: true,
        title: "Hydrate the existing document",
        body: "Pass `hydrate: true` in `src/entry.client.ts` so the browser adopts the server's HTML and query answers instead of starting from scratch. If a visitor's browser doesn't support the Navigation API, we ignore `NavigationUnsupported` quietly. Ordinary links still load full server-rendered pages.",
        file: "src/entry.client.ts",
        code: clientEntry(false),
      },
      {
        id: "serve-locally",
        title: "Pick up custom entries",
        body: "Keep `adeptus()` in the starter’s `vite.config.ts` and restart Vite. The plugin detects your custom files and still builds both entries together. On production builds it adds the `__ROUTER_NONCE__` placeholder that pairs with `scriptNonce` on the server.\n\nIf you already own a separate client and server build pipeline, the lower-level config below uses `routerPlugin()` just for dev and preview. With this alternative, build each side explicitly using `vp build` and `vp build --ssr src/entry.server.ts`.",
        file: "vite.config.ts · separate builds only",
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
        body: "Start the dev server and stream the raw HTML with `curl -NsS` in a second terminal. You'll see “Trail notes” and “Checking trail…” arrive immediately, followed a second later by the streamed patch containing “Bridge open”. Essential content works even with JavaScript disabled, while late patches need scripting to swap into the DOM. If a resource takes longer than `streamTimeout` (60 seconds by default), the stream closes and the browser fetches it on its own.",
        file: "Terminal",
        code: `npm exec -- vp dev --port 5174 --strictPort

curl -NsS http://localhost:5174/`,
      },
      {
        id: "status-codes",
        title: "Status codes",
        body: "Each kind of request answers with its own codes. A document's status comes from its screen, and `options.status` in `src/app.server.ts` (or the `status` option of `ServerRouter.handler`) overrides the status of a screen whose data the server loaded, unless its first draw threw: it returns `Option.some(code)` or `Option.none()` to keep the page's. A declared error says its own status: the `httpApiStatus` annotation of its schema (a query's `error`, a route's `load.error`, a form's `error`), such as `Schema.TaggedError<NotFound>()(\"NotFound\", { id: Schema.String }, { httpApiStatus: 404 })`, answers the document, the query endpoint and the action alike, and 422 without one. Effect's `HttpApiError` classes and `HttpApiSchema.status` set the same key, and a status outside 400 to 599 throws where the schema is declared. A failure the schema does not declare is a 500.",
        table: {
          headers: ["Request and outcome", "Status"],
          rows: [
            ["Document: ready screen", "`200`"],
            ["Document: no route matches", "`404`, drawn by `screens.notFound`"],
            ["Document: params or search do not decode", "`400`"],
            ["Document: a guard or load redirects", "`302` with `Location`"],
            [
              "Document: a load fails with a declared error / with anything else",
              "its schema's `httpApiStatus`, else `422` / `500`",
            ],
            [
              "Document: a view throws while the server draws it",
              "`500`, `private, no-store`, with the script: the browser tries to draw the screen",
            ],
            ["Document: the first screen takes longer than `firstScreenTimeout` (30 s)", "`504`"],
            [
              "Query endpoint: success / missing or bad `args` / declared error / refused by `authorize`",
              "`200` / `400` / its schema's `httpApiStatus`, else `422` / `403`",
            ],
            [
              "Form action, native: saved / invalid / refused / another origin / too large",
              "`303` / `422` / its error's `httpApiStatus`, else `422` / `403` / `413`",
            ],
            [
              "Form action, enhanced: saved / invalid or refused",
              "`200` with the result and an optional `Location` / `422`, or a refusal's `httpApiStatus`, with the failure",
            ],
          ],
        },
      },
      {
        id: "seo",
        subsection: true,
        title: "Streaming, crawlers and readers without JavaScript",
        body: "The server renders the first screen and `head` with the page's `query` or server-rendered `load`. Use that data for titles, descriptions, main content and anything else that must work without scripts. Keep `resources` for optional content like the trail report.\n\nThe server can include a fresh result in the first screen. If it sends `loading` instead, browsers and crawlers without JavaScript keep seeing `loading`. A late `ready` or `error` patch arrives in a `<template>` that a script must insert. Even a fast query can arrive late. Render [native forms and their feedback](/docs/actions#action-failures) outside `ui.stream`.\n\nLive data that keeps changing (an SSE feed, a WebSocket) is not a resource: hold the connection in a service the page `provides`, write what arrives into a `SubscriptionRef`, and let components follow it, as `examples/orbit/src/live` does.",
      },
      {
        id: "public-cache",
        subsection: true,
        title: "Cache public documents",
        body: 'Documents are `private, no-store` by default, because they can hold a reader\'s data. A page that is the same for everyone can say otherwise with the `headers` option: `headers: () => ({ "cache-control": "public, max-age=60" })`. The server still sends `private, no-store` when the render read a `no-store` answer or set a cookie, and logs a warning. Browsers may keep `no-store` pages out of their back/forward cache; the router restores its own screens from the store or from `persist` either way.',
      },
    ],
  },
  {
    slug: "http",
    project: "trail-server",
    title: "Effect HTTP",
    summary:
      "Share one typed query contract between SSR and browser navigation while keeping your database code strictly on the server.",
    group: "Server and HTTP",
    sections: [
      {
        id: "share-a-contract",
        title: "Share the query contract",
        body: "Start from the two-page app in [Server rendering](/docs/server-rendering). You won't even need to touch `src/app.ts`. Switching `Title` from `Query.define` to `Query.Service` splits the *contract* (what arguments it takes and what it returns) from the *implementation* (how the server reads it). `Query.endpoint` then gives the browser a same-origin URL and typed fetcher.",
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
        title: "Serve the query over HTTP",
        body: "In the manual entry from [Server rendering](/docs/server-rendering#handle-a-request), use `createServerEntry` to handle both documents and the query endpoint. SSR calls the service directly. The browser calls the same service over HTTP. In a starter with generated entries, export `queries` from `src/app.ts` and `services` from `src/app.server.ts` instead.",
        file: "src/entry.server.ts",
        code: `import { Effect } from "effect"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { Title, titleEndpoint } from "./title"

const reads = Title.toLayer(() => Effect.succeed("Trail notes"))
const options = {
  queries: [titleEndpoint],
  requestLayer: () => reads,
  scriptNonce: import.meta.env.PROD,
}
const entry = createServerEntry(app, options)
export const { render, handleRequest, apiPrefixes, pages, dispose } = entry`,
      },
      {
        id: "connect-the-browser",
        subsection: true,
        title: "Supply the browser implementation",
        body: "On the client, wire `Title` to `titleEndpoint.fetch`. It serializes query arguments into the `args` search parameter, sends same-origin credentials, and decodes the response against your schema.",
        callout: {
          kind: "warning",
          body: "Always authorize private reads inside your server handler: a route guard only protects page navigation and cannot stop someone from calling `/_data/...` directly. Never pass secrets in query arguments.",
        },
        file: "src/entry.client.ts",
        code: clientEntry(true),
      },
      {
        id: "verify-the-endpoint",
        title: "Check the request boundary",
        body: 'Restart the dev server on port 5174 and probe the endpoint with `curl`. A valid call returns the JSON string `"Trail notes"`, missing `args` returns HTTP 400, and an unknown path under `/_data` returns 404. Then open `/map` in your browser, open the Network panel, and click **Back to notes** to watch the client fetch `/_data/title` on demand.',
        file: "Terminal",
        code: `curl -i 'http://localhost:5174/_data/title?args=%7B%7D'
curl -i http://localhost:5174/_data/title
curl -i http://localhost:5174/_data/missing`,
      },
      {
        id: "live-events",
        title: "Stream live events with Effect",
        body: "A page resource settles once. For repeated updates, expose an Effect `Stream` through `HttpApiSchema.StreamSse`. This public example sends two typed updates and closes. Effect encodes each update as JSON in a message event. The `keepAlive` interval adds comments on long connections.",
        file: "src/app.server.ts",
        code: `import { Effect, Layer, Schema, Stream } from "effect"
import { HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

const Update = Schema.Struct({ text: Schema.String, done: Schema.Boolean })
const report = HttpApiEndpoint.get("report", "/api/report", {
  success: HttpApiSchema.StreamSse({ data: Update, keepAlive: "15 seconds" }),
})
const api = HttpApi.make("trails").add(HttpApiGroup.make("live").add(report))
const handlers = HttpApiBuilder.group(api, "live", group =>
  group.handle("report", () => Effect.succeed(Stream.make(
    { text: "Reading trail conditions", done: false },
    { text: "Trail open", done: true },
  ))),
)
export const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
)`,
        callout: {
          kind: "warning",
          body: "A feed GET can arrive cross-site or repeat after a disconnect. The form action origin check does not apply. Start work in an authorized form action. Validate the host and origin for private browser feeds and authorize every subscription, including reconnects. Browsers can omit `Sec-Fetch-Site` on LAN HTTP requests. Use trusted HTTPS to test private feeds rather than relaxing the origin check.",
        },
      },
      {
        id: "connect-routes",
        subsection: true,
        title: "Connect the routes to the entry",
        body: 'With a generated entry, exporting `routes` above is enough. With the manual entry in this guide, import and pass the Layer as shown below. Use `Layer.mergeAll` to combine HTTP routes. Read services from `appLayer` or `requestLayer` inside the handler. If registration itself needs a service, supply it with `Layer.provide`. Exact queries win first. The HTTP router owns `/api` and `/_data`, including unknown paths. To use a custom prefix, export `apiPrefixes` beside `routes` or pass it to `createServerEntry`. Include every prefix the router should handle.\n\nRun `curl -N http://localhost:5174/api/report` to see the messages. An open stream can [keep an old server entry alive during a Vite reload](/docs/directory-structure#server-reloads). In the browser, close EventSource on the final update and when the page closes. For named events and resumable IDs use `events` instead of `data` and read `request.headers["last-event-id"]`. The [live events guide](https://github.com/adeptus-org/adeptus/blob/main/packages/adeptus/skills/adeptus-fullstack/references/live-events.md) shows how to start on a button click or automatically when a `Page.ref` mounts in the browser. In both cases a page service owns the connection and a component draws the updates. The same guide ships in `node_modules/@adeptus/core/skills/adeptus-fullstack/references/live-events.md`.',
        file: "src/entry.server.ts · replace entry",
        code: `import { routes } from "./app.server"

const entry = createServerEntry(app, { ...options, routes })`,
      },
      {
        id: "layout-feed",
        subsection: true,
        title: "Refresh a layout query from a live feed",
        body: "A job can finish after the reader leaves its page. For a sidebar shared across pages, listen in the layout’s `provides` layer to a separate feed that sends the current version on each connection and a new version whenever a job starts or finishes. Call `ReportList.invalidate({})` there to refresh the list. If that read fails, the old list stays on screen and `RouterStatus.refresh` is `Failed`. Follow it to [invalidate again](https://github.com/adeptus-org/adeptus/blob/main/packages/adeptus/skills/adeptus-fullstack/references/live-events.md#recover-from-a-failed-refresh).\n\nThe layer also runs during SSR. Fork the listener with `Effect.forkScoped` and wait inside that fiber for a `Deferred` that the layout’s `Page.ref` completes in the browser. This keeps `EventSource` out of server rendering and closes it when the layout goes away. See the [layout feed example](https://github.com/adeptus-org/adeptus/blob/main/packages/adeptus/skills/adeptus-fullstack/references/live-events.md#refresh-a-layout-query-from-a-live-feed).",
      },
      {
        id: "endpoint-errors",
        subsection: true,
        title: "Map failures and paths explicitly",
        body: "Endpoint paths must be static and same-origin. By default `routerPlugin()` reserves `/api` and `/_data` before checking static files (passing `apiPrefixes` replaces those defaults). A declared query error answers with the status its schema's `httpApiStatus` annotation gives, or 422 without one (see [Status codes](/docs/server-rendering#status-codes)), while network or decode errors go through `onTransportError`. Query endpoints accept `GET` and `HEAD` only. Handle writes through [server actions](/docs/actions#bind-native-post).",
      },
      {
        id: "existing-api",
        title: "Connect an existing HttpApi",
        body: 'Already have a generated Effect `HttpApi` client? Use `Query.fromHttpApi` from `@adeptus/core` inside your query fetcher with `responseMode: "decoded-and-response"`. It automatically forwards request cancellation and lets Adeptus inspect HTTP cache headers under `freshness: "http"`. For raw `FetchHttpClient` calls, wrap them with `Query.withFetchOptions(ctx, call)` and pass headers to `ctx.respond(new Headers(response.headers))`.',
      },
    ],
  },
  {
    slug: "sessions",
    project: "trail-sessions",
    startsFrom: "server-rendering",
    title: "Sessions and config",
    summary:
      "Pass a public session identity from the server to the browser so switching accounts never leaks the previous user's cached data.",
    group: "Server and HTTP",
    sections: [
      {
        id: "public-settings",
        title: "Configure a signed-in app",
        body: "Start from a fresh copy of the [server-rendered trail app](/docs/server-rendering) and add a `PublicConfig.Service` for any non-sensitive settings the browser needs on boot: here, a display unit (`km` or `mi`) and an opaque account identifier.\n\nEverything in `PublicConfig` is readable by client JavaScript, so keep session cookies, tokens, and private account details strictly on the server.",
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
        body: "In `src/entry.server.ts`, encode the config into the document and pass `Session.fixed(identity)` in `requestLayer` so the server tags its rendered data with the right account. In production, derive `identity` from your authenticated request (and include the tenant ID in multi-tenant apps), while still enforcing real authorization inside your backend queries and writes.",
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
        body: "Read `TrailConfig` before calling `start` so the browser boots with the exact same identity the server rendered (use an empty string for an anonymous visitor). Call `changeAccount` after your backend confirms a sign-in, sign-out, or workspace switch.\n\nUpdating the ref interrupts in-flight requests and partitions cached queries and history entries by identity. It's a client-side cache boundary, not an auth mechanism. A full page reload always starts fresh from whatever identity the server sends.",
        file: "src/entry.client.ts",
        code: `import { Effect, SubscriptionRef } from "effect"
import { Session } from "@adeptus/core"
import { PublicConfig, start } from "@adeptus/core/web"
import { app } from "./app"
import { TrailConfig } from "./config"

const config = Effect.runSync(PublicConfig.read(TrailConfig))
document.documentElement.dataset.units = config.units
const current = Effect.runSync(SubscriptionRef.make(config.identity))

const running = await start(app, {
  root: "#view",
  hydrate: true,
  session: Session.fromRef(current),
})

export const changeAccount = (identity: string) =>
  Effect.runPromise(SubscriptionRef.set(current, identity))

if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "verify-the-boundary",
        title: "Check the boundary",
        body: 'Run `npm run dev` and inspect the `<html>` element: you should see `data-units="km"`. Change `units` to `"mi"` in `entry.server.ts`, reload, and confirm it updates. If the embedded payload is missing or corrupted, `PublicConfig.read` fails cleanly with `InvalidPublicConfig` (in unit tests, supply values directly with `TrailConfig.layer`).\n\nFor a complete two-account test covering denied reads, form validation, and late responses arriving after an account switch, see `scripts/adoption-pilot/pilot.test.ts` (run via `npm run qa:package`).',
      },
    ],
  },
  {
    slug: "deployment",
    title: "Build and deploy",
    summary:
      "Compile both halves of an SSR app, serve them on Node, or prerender static HTML when your pages don't need a runtime server.",
    group: "Development",
    sections: [
      {
        id: "build-both-entries",
        title: "Build the browser and server entries",
        body: "The [starter](/docs/quick-start) builds browser assets in `dist/client` and the server entry and Node launcher in `dist/server` with one command. Run the built app and open `http://127.0.0.1:3000/trails/Calima` directly. If you followed [Server rendering](/docs/server-rendering), try `/map` instead. Follow a link and use Back to check browser navigation.",
        file: "Terminal",
        code: `npm run typecheck
npm run build
npm start`,
      },
      {
        id: "host-node",
        subsection: true,
        title: "Serve the built app on Node",
        body: "`npm start` runs `node dist/server/start.mjs`. Ship both build directories with `package.json` and installed runtime dependencies. Set `HOST` and `PORT` for the listener and `ORIGIN` to your public origin behind a proxy. The default listener is `127.0.0.1:3000`. Keep the raw HTML shell and server code private.\n\nIf you already maintain a custom Node host, this optional example shows how to dispatch requests manually and limit assets to built JS and CSS files. This version imports `@adeptus/core/vite` and needs Vite installed.",
        file: "server.mjs · optional custom host",
        code: `import { readdir, readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { dispatch, requestOf, send } from "@adeptus/core/node"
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
        body: "With `npm start` running, check the starter’s root, detail page, and missing route. Expect status codes 200, 200, and 404. For the streaming example use `/map` in place of `/trails/Calima`. Check that any reverse proxy preserves status codes and streams the response without buffering.",
        file: "Terminal",
        code: `curl -iN http://127.0.0.1:3000/
curl -i http://127.0.0.1:3000/trails/Calima
curl -i http://127.0.0.1:3000/missing`,
      },
      {
        id: "static-hosts",
        title: "Publish static documents",
        body: 'For a known set of public pages, set `output: "static"` in the [starter config](/docs/quick-start#add-an-outlet), run `npm run build`, and publish `dist/`. For dynamic paths, export `pagePaths` from `src/app.ts`. Use the same collection for the links and the generated documents. The static template already does this. When upgrading from a fixed `prerender` list, remove that option from the Vite config so it no longer overrides `pagePaths`. Static HTML ships without client JavaScript by default. Set `hydrate: true` for browser interactions. Dynamic sessions, actions, per-request nonces, and HTTP endpoints need a live runtime.\n\nFor a custom pipeline, see `website/prerender.mjs`. This site calls `render` for each path, checks HTTP status, and writes the HTML files alongside a `404.html`. From the repo root you can run `npm run build:docs` followed by `npm run preview:docs`.',
        file: "src/app.ts · static template",
        code: `export const pagePaths = [
  app.href(home),
  ...trails.map(name => app.href(trail, { name })),
]`,
      },
      {
        id: "spa",
        title: "Choose a browser-only build",
        body: 'In the starter use `adeptus({ output: "spa" })` and publish `dist/` with a fallback to `index.html` for document paths. Route API paths and static assets before your SPA fallback. If you maintain your own browser entry, call `start` without `hydrate`. With a custom build pipeline, `routerPlugin({ ssr: false })` can still serve local API routes during development.',
      },
    ],
  },
  {
    slug: "testing",
    project: "trail-testing",
    startsFrom: "server-rendering",
    title: "Testing and debugging",
    summary:
      "Test route matching in milliseconds, assert against real streamed HTML in memory, and track down startup or streaming bugs quickly.",
    group: "Development",
    sections: [
      {
        id: "test-urls",
        title: "Test URLs without loading data",
        body: 'Using the app from [Server rendering](/docs/server-rendering), create a `test/` folder and start by testing your route tree directly. `app.tree.match` decodes paths and search schemas without touching guards or loaders. It is an Effect, so the test runs it with `it.effect` from `@effect/vitest`, which works for async codecs too (the starters install it; elsewhere, `npm install -D @effect/vitest vitest@5.1.2`, the Vitest that Vite+ runs). A route without an `id` is named by its full path pattern, so the map\'s `routeId` is `"/map"`. When a route has typed params or search fields, add a test for bad input and assert `Invalid`.',
        file: "test/routes.test.ts",
        code: `import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { app } from "../src/app"

const match = (path: string) => app.tree.match(new URL(path, "https://trails.test"))

it.effect("the map has a direct URL", () =>
  Effect.gen(function* () {
    expect(yield* match("/map")).toMatchObject({ _tag: "Matched", routeId: "/map" })
    expect(yield* match("/unknown")).toMatchObject({ _tag: "NotFound" })
  }),
)`,
      },
      {
        id: "test-ssr",
        title: "Check the actual HTML response",
        body: "Because `render` takes a standard Web `Request` and returns a `Response`, you can test full SSR and streaming in memory without binding a port. Reading `response.text()` waits for the whole stream so you can assert that the initial heading arrived before the delayed report. If a test only checks the status code, always cancel `response.body` so per-request services clean up immediately.",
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
        body: "Add `test` and `vite.config.ts` to `include` in `tsconfig.json`, then run the type check and test suite from your app root. Remember that `response.text()` checks ordering in the finished HTML. Use `curl -NsS` from [Server rendering](/docs/server-rendering#watch-the-stream) to verify your host actually flushes the first chunk early.",
        file: "Terminal",
        code: `npm exec -- tsc --noEmit
npm exec -- vp test run`,
      },
      {
        id: "test-navigation",
        title: "Test a navigation in memory",
        body: "`Testing.router(app)` from `@adeptus/core/testing` runs the app's router over a history in memory, with no document, for an app made with `App.define` or `WebRouter.define`. It returns once the first screen is decided; `{ url }` starts it elsewhere and `{ services }`, a Layer, gives what the pages read. Write the test with `it.effect` from `@effect/vitest`, which gives it a Scope and Effect's `TestClock` (the starters install it). Fork the navigation, move the clock, and read `router.state` in between: during a `when-ready` navigation the origin stays on screen and `state.origin.phase` is `\"pending\"`. The router closes with the test's scope. The [Quick start](/docs/quick-start#first-test) project ships the simpler version of this test.",
        file: "test/navigation.test.ts",
        code: `import { Effect, Fiber, Schema } from "effect"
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

// it.effect gives the test a Scope and a TestClock.
it.effect("keeps the list until the notes arrive", () =>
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
)`,
      },
      {
        id: "interrupt-navigation",
        subsection: true,
        title: "Interrupt a pending navigation",
        demo: "history",
        body: "Start on A and open C while B is still loading. Press Back to see whether B entered history. Switch between When ready and Immediate to compare the two policies in an in-memory router.\n\nThe test below controls the order of events. The first `Deferred` signals that page B has started loading. The second holds its response until C has opened. Now you can check both the screen and the Back destination without guessing how long to wait.",
        file: "test/history.test.ts",
        code: `import { Deferred, Effect, Fiber, Option, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"

it.effect("keeps B out of history when C interrupts it", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const page = Page.define({
      path: "/:slug",
      params: { slug: Schema.String },
      load: ({ params }) => Effect.gen(function* () {
        if (params.slug === "b") {
          yield* Deferred.succeed(started, undefined)
          yield* Deferred.await(release)
        }
        return params.slug
      }),
      view: (page, { el }) => el("h1", {}, page.data),
    })
    const app = App.define({ pages: [page] })
    const router = yield* Testing.router(app, { url: "/a" })
    const pending = yield* Effect.forkChild(Effect.flip(router.navigate("/b")))
    yield* Deferred.await(started)
    expect((yield* router.state).screen.href).toBe("/a")

    yield* router.navigate("/c")
    yield* Deferred.succeed(release, undefined)
    expect((yield* Fiber.join(pending))._tag).toBe("NavigationAborted")
    expect((yield* router.state).screen.href).toBe("/c")
    const previous = yield* router.urlAt(-1)
    expect(Option.map(previous, url => url.pathname)).toEqual(Option.some("/a"))
  }),
)`,
      },
      {
        id: "test-server-entry",
        subsection: true,
        title: "Test server rendering and actions in process",
        body: "`Testing.server(app, { services, actions })` answers requests as the generated server entry does, without Vite or a port. `server.fetch(path)` returns the `Response` for a document or a query endpoint (pass `queries`), and `server.submit(path, intent, fields)` posts a native form from the server's own origin: a post that saves answers `303`, invalid input `422` with the page drawn again. `services` are built once for the server and released with the test's scope, so the next document reads what an action wrote; `requestLayer` is built for each request, like the `services` of `src/app.server.ts`. Read or cancel each body so its request is released. With `@effect/vitest`, `it.effect` provides the scope and the `TestClock` for both.",
        file: "test/server.test.ts",
        code: `import { Effect, Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { ServerActions } from "@adeptus/core/server"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import { expect, it } from "@effect/vitest"

const rename = FormAction.define({
  input: Schema.Struct({
    title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })),
  }),
  success: Schema.String,
  error: Schema.String,
})
const Fields = Page.component(
  {
    name: "Fields",
    state: () => ({
      title: Input.local({ id: "title" }),
      save: Button.local({ id: "save", type: "submit" }),
    }),
  },
  ({ intent }: { intent: { readonly name: "intent", readonly value: "rename" } }, _, ui) => {
    const { title, save } = ui.state.value
    return ui.el("p", {},
      title.render({}, () => Input.Root(ui, title, { attrs: { name: "title", "aria-label": "Title" } })),
      save.render({}, () => Button.Root(ui, save, { attrs: intent }, "Save")))
  },
)
const editor = Page.define({
  path: "/edit",
  actions: { rename },
  view: (page, ui) =>
    ui.el("form", { method: "post" },
      ui.el("h1", {}, "Edit"),
      Fields(ui, { intent: page.intent("rename") })),
})
const app = App.define({ pages: [editor] })
const actions = ServerActions.forPage(editor, {
  rename: ({ input }) => Effect.succeed(input.title),
}, { rename: { redirect: "/edit" } })

it.effect("renders the editor", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { actions })
    const response = yield* server.fetch("/edit")
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.text())).toContain("<h1>Edit</h1>")
  }),
)

it.effect("saves a native post and redirects", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { actions })
    const response = yield* server.submit("/edit", "rename", { title: " Atlas " })
    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toBe("/edit")
  }),
)

it.effect("refuses a blank title", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { actions })
    const response = yield* server.submit("/edit", "rename", { title: "  " })
    expect(response.status).toBe(422)
    yield* Effect.promise(async () => response.body?.cancel())
  }),
)`,
      },
      {
        id: "check-hydration",
        title: "Check the app in a browser",
        body: "A quick smoke test catches most integration issues: disable JavaScript, load `/map`, and verify the heading and link work on their own. Re-enable JavaScript, reload, click **Back to notes**, and press your browser's Back button. Client navigation should keep the same document without a reload. If you wired up [Effect HTTP](/docs/http), check the Network panel to confirm client clicks fetch `/_data/title` while direct visits embed it in the HTML.",
      },
      {
        id: "diagnose-startup",
        subsection: true,
        title: "Diagnose an empty outlet",
        body: "If the page mounts blank, the error tag usually points straight to the cause:",
        list: [
          "`RootNotFound`: the selector passed to `start` doesn't match any element in `index.html`.",
          "`InvalidShell`: `index.html` is missing `<!--router-view-->` or `<!--router-tail-->`, or they're out of order.",
          "`InvalidPages`: a route ID in `Route.tree` doesn't match the keys in `WebRouter.define({ pages })`.",
          "**404 on refresh in production**: your static host or proxy isn't forwarding direct document URLs to the renderer.",
          "`AppDisposed`: code called the handle returned by `start` after `dispose()`, for example from a module kept across a hot reload.",
          "**A page renders only in the browser**: one of its levels has no public schema. Pass `onClientOnly: routes => console.warn(routes)` to `ServerRouter.handler` to list them.",
        ],
      },
      {
        id: "diagnose-streaming",
        subsection: true,
        title: "Diagnose a stalled report",
        body: "Start by inspecting the raw HTTP response with `curl -NsS`. If nothing arrives until the slow resource finishes, a proxy or host is buffering the whole body before flushing. If the patch *does* arrive in the HTML but the page stays in its loading state, open the browser console for blocked inline scripts (check that the CSP nonce header matches the `<script nonce=...>` tags) and verify that your client and server bundles came from the same build.",
      },
    ],
  },
]
