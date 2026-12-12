import type { Article } from "./article-model"

export type { Article } from "./article-model"

export const articles: ReadonlyArray<Article> = [
  {
    slug: "quick-start",
    title: "Quick start",
    summary: "Build a page that loads a greeting, renders it in the browser, and has an address of its own.",
    group: "Start here",
    sections: [
      {
        id: "set-up",
        title: "Set up your workspace",
        body: "Start at the root of an Effect Router checkout with Node.js 24.22.0. Installing the workspace builds the local package. Create a small app alongside it so Vite can resolve the same copies of `effect` and `effect-router` that the examples use.",
        file: "Terminal",
        code: `npm ci
mkdir -p hello-router/src`,
      },
      {
        id: "define-a-route",
        title: "Define a route and a page",
        body: "A route describes the data a page needs. The tree gives it an address. In the ready view, TypeScript infers that `page.data` is the string returned by the loader.",
        file: "hello-router/src/app.ts",
        code: `import { Effect } from "effect"
import { Route, Router } from "effect-router"
import { Page, WebRouter } from "effect-router/web"

const home = Route.define({
  id: "home",
  load: () => Effect.succeed("Hello, router!"),
})

const tree = Route.tree([{ path: "/", route: home }])
class AppRouter extends Router.Service<AppRouter>()("hello/Router", tree) {}

const homeView = Page.template(home, (page, { el }) =>
  el("h1", {}, page.data)
)

export const app = WebRouter.define({
  router: AppRouter,
  pages: { home: { views: { ready: homeView } } },
})`,
      },
      {
        id: "add-an-outlet",
        title: "Give the page an outlet",
        body: "The outlet is the element where the router mounts the active page. Load the browser entry as a module so it can import the app.",
        file: "hello-router/index.html",
        code: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Hello, router!</title>
  </head>
  <body>
    <main id="view" tabindex="-1"></main>
    <script type="module" src="/src/entry.client.ts"></script>
  </body>
</html>`,
      },
      {
        id: "mount-the-app",
        title: "Mount the app",
        body: "Pass the same outlet selector to `start`. This entry uses the browser platform and its default anonymous session. The browser must support the Navigation API for this client-only example.",
        file: "hello-router/src/entry.client.ts",
        code: `import { start } from "effect-router/web"
import { app } from "./app"

await start(app, { root: "#view" })`,
      },
      {
        id: "run-locally",
        title: "Run it locally",
        body: "Run this from the checkout root, then open `http://localhost:5173/` (or the local URL printed by Vite if that port is busy). The heading should read “Hello, router!” Change the string in your loader and reload to see that the view reads its value from the route.",
        file: "Terminal",
        code: `npm exec -- vp -C hello-router dev`,
      },
    ],
  },
  {
    slug: "routes",
    title: "Route definitions",
    summary: "Describe what a URL accepts, what its page loads, and where the route sits in the application.",
    group: "Guides",
    sections: [
      {
        id: "decode-the-url",
        title: "Decode path and search parameters",
        body: "At `/projects/atlas?tab=notes`, the path identifies the project and the search field selects a tab. Declare both with Effect Schema. The loader receives decoded values, including the optional tab. An unsupported tab value produces an invalid address.",
        file: "routes.ts",
        code: `import { Effect, Schema } from "effect"
import { Route } from "effect-router"

export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  search: Schema.Struct({
    tab: Schema.optional(Schema.Literals(["overview", "notes"])),
  }),
  load: ({ params, search }) => Effect.succeed({
    id: params.id,
    tab: search.tab ?? "overview",
  }),
})

export const tree = Route.tree([
  { path: "/projects/:id", route: project },
])`,
      },
      {
        id: "build-a-link",
        title: "Build a link from a route",
        body: "Pass the route and its typed arguments to the tree. Changing its path in the tree updates every link built this way. Inside a view, `page.href` uses the mounted tree. For an encoder that can fail, `tree.link` exposes the failure in the Effect error channel.",
        file: "links.ts",
        code: `import { project, tree } from "./routes"

const overview = tree.href(project, { id: "atlas" })
// /projects/atlas

const notes = tree.href(project, { id: "atlas" }, {
  search: { tab: "notes" },
})
// /projects/atlas?tab=notes`,
      },
      {
        id: "nest-pages",
        title: "Keep a layout around child pages",
        body: "Give a branch a layout route, an index page, and children with relative paths. In this example each route declares the inherited `id` parameter. Give the layout its own ready view and place an element with `data-router-outlet` where the active child belongs. Switching from overview to edit for the same project can then preserve the surrounding layout.",
        file: "Route tree",
        code: `Route.tree([
  {
    path: "/projects/:id",
    layout: projectLayout,
    index: project,
    children: [{ path: "edit", route: projectEdit }],
  },
])`,
      },
      {
        id: "guard-a-route",
        title: "Redirect before loading",
        body: "Guards run before a branch loads. A redirect lets a retired address lead readers to its replacement while preserving its search string and fragment. On the server this results in an HTTP redirect.",
        file: "routes.ts",
        code: `const legacyProjects = Route.define({
  id: "legacy-projects",
  guards: [
    Route.guard(({ url }) =>
      Route.redirect("/projects/atlas" + url.search + url.hash)
    ),
  ],
  load: () => Effect.void,
})`,
      },
    ],
  },
  {
    slug: "navigation",
    title: "Navigation",
    summary: "Follow a typed link, choose when the address changes, and show feedback where a navigation starts.",
    group: "Guides",
    sections: [
      {
        id: "follow-a-link",
        title: "Start with a real link",
        body: "Render an anchor with the URL returned by `page.href`. Its destination is available to the browser for opening in another tab or copying. A normal click is handled by the mounted router. Give the link a stable `data-router-link` value if you want to identify it by key from navigation state.",
        file: "project.view.ts",
        code: `import { Page } from "effect-router/web"
import { project } from "./routes"

export const projectView = Page.template(project, (page, { el }) =>
  el("a", {
    href: page.href(project, { id: page.params.id }, {
      search: { tab: "notes" },
    }),
    "data-router-link": "project-notes",
  }, "Read project notes")
)`,
      },
      {
        id: "choose-when-to-commit",
        title: "Choose when the address changes",
        body: "With the default `commit: \"when-ready\"`, a link to a cold route keeps the current page and URL visible while the next page prepares. Use `commit: \"immediate\"` when the destination has a meaningful loading screen. Opening a URL directly or traversing history can also show that destination’s loading screen when usable data is missing.",
        file: "routes.ts",
        code: `const activity = Route.define({
  id: "activity",
  commit: "immediate",
  load: () => Route.query(RecentActivity, {}),
})`,
      },
      {
        id: "show-feedback",
        title: "Show feedback on the link",
        body: "While a deferred navigation waits, the router can mark its source with `data-navigation`. A failed load stays at the origin by default if the URL has not yet committed. Set a route’s `onLoadError` to `destination` when its own error view should explain the failure.",
        file: "styles.css",
        code: `a[data-navigation="pending"] {
  cursor: progress;
  text-decoration-style: dotted;
}

a[data-navigation="failed"] {
  text-decoration: underline wavy;
}`,
      },
      {
        id: "navigate-from-code",
        title: "Navigate from code",
        body: "Keep the handle returned by `start` when your app needs to navigate after a command. Await a navigation to observe its completion. The same handle exposes `back`, `forward`, and `dispose`. Dispose it when its host is removed.",
        file: "Browser entry",
        code: `const running = await start(app, { root: "#view" })

await running.navigate(app.href(project, { id: "atlas" }))
await running.navigate(app.href(project, { id: "orbit" }), {
  history: "replace",
})`,
      },
    ],
  },
  {
    slug: "data-loading",
    title: "Data loading",
    summary: "Read shared data through a query and let slower, secondary content arrive after the page.",
    group: "Guides",
    sections: [
      {
        id: "define-a-query",
        title: "Give a read a name and a schema",
        body: "A query describes its arguments, successful result, and fetch operation. Here the data comes from memory. A real fetch can use an Effect service for a database or HTTP client. Keep the query name stable and use the same definition wherever the app reads the same data.",
        file: "queries.ts",
        code: `import { Effect, Schema } from "effect"
import { Query } from "effect-router"

export const ProjectById = Query.define("guide/ProjectById", {
  args: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, title: Schema.String }),
  staleTime: "1 minute",
  fetch: ({ id }) => Effect.succeed({ id, title: "Project " + id }),
})`,
      },
      {
        id: "load-the-page",
        title: "Make the query the route’s loader",
        body: "Return `Route.query` directly from the loader. The router can see which entry the page needs before it fetches anything. A layout and a child that ask for this query with the same arguments can share an in-flight read. The query owns the entry’s key and freshness policy.",
        file: "routes.ts",
        code: `import { Schema } from "effect"
import { Route } from "effect-router"
import { ProjectById } from "./queries"

export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  load: ({ params }) => Route.query(ProjectById, { id: params.id }),
})`,
      },
      {
        id: "defer-a-resource",
        title: "Defer secondary data",
        body: "If the title is enough to open the page, fetch notes as a named resource. The resource gets the resolved project and has its own loading, ready, and error states. In the template, `ui.stream` renders the appropriate state and gives the server a region it can update as notes arrive.",
        file: "Route option and template expression",
        code: `// Inside Route.define, with NotesByProject defined as a query:
resources: ({ data }) => ({
  notes: Route.query(NotesByProject, { id: data.id }),
})

// Inside Page.template, with a string array as the query result:
ui.stream(page.resources.notes, {
  loading: () => ui.el("p", {}, "Loading notes…"),
  ready: (notes) => ui.el("ul", {},
    ...notes.map((note) => ui.el("li", {}, note))),
  error: (error) => ui.el("p", { role: "alert" }, error.message),
})`,
      },
      {
        id: "invalidate-an-entry",
        title: "Invalidate the data that changed",
        body: "Inside an Effect using the router’s store, call `invalidate` with the arguments for one project, or omit them to invalidate every entry of the query. When one query calls another query’s `get` inside its fetch, the store also tracks that dependency.",
        file: "Invalidation",
        code: `const refreshAtlas = ProjectById.invalidate({ id: "atlas" })
const refreshAllProjects = ProjectById.invalidate()`,
      },
      {
        id: "browser-query-endpoint",
        title: "Read a query over HTTP",
        body: "The Market example uses one query contract for a market’s details. Its browser layer implements the read with a same-origin GET. The application chooses the endpoint path and maps transport failures to its own `MarketError`. The route still uses `Route.query(MarketDetail, { id })`.",
        file: "examples/market/src/data.ts · detail endpoint",
        code: `import { Query } from "effect-router"
import { failure, MarketDetails, MarketError, MarketId } from "./market"

export class MarketDetail extends Query.Service<MarketDetail>()("public/MarketDetail", {
  args: { id: MarketId },
  success: MarketDetails,
  error: MarketError,
  staleTime: "1 minute",
  whenStale: "wait",
}) {}

export const marketDetailEndpoint = Query.endpoint(MarketDetail, {
  path: "/public-demo/_data/detail",
  onTransportError: () => failure("network", "Could not read the market response."),
})

export const detailClient = MarketDetail.toLayer(marketDetailEndpoint.fetch)`,
      },
      {
        id: "serve-a-query",
        title: "Serve the query from the application",
        body: "Market supplies its Coinbase-backed `marketReads` layer to both the HTTP endpoint and its SSR renderer. Initial rendering reads the service directly. Later browser reads use the endpoint through the layer passed to `start`. This excerpt serves the detail endpoint. The full app also dispatches list and trades requests. Each request gets its own query store.",
        file: "examples/market/src/entry.server.ts · detail endpoint",
        code: `import { HttpRouter } from "effect/http"
import { mount, queryRoute } from "effect-router/server/http"
import { marketDetailEndpoint } from "./data"
import { marketReads } from "./data.server"

const reads = queryRoute(marketDetailEndpoint, {
  status: (error) => error.status ?? 502,
}).pipe(HttpRouter.provideRequest(marketReads))

export const { handleRequest, dispose } = mount(
  "/public-demo/_data",
  HttpRouter.toWebHandler(reads),
)`,
      },
      {
        id: "generated-client",
        title: "Read from an existing HttpApi",
        body: "If you have a generated client, pass its decoded value and response to `fromHttpApi`. The query owns the cache. Set `freshness` to `http` to follow Cache-Control and Age. A no-store response always prevents reuse. Map transport errors to the query’s declared error schema. Use a normal link for a downloadable file.",
        file: "Browser layer for an existing API",
        code: `import { Effect } from "effect"
import { fromHttpApi } from "effect-router/http"

const detailClient = MarketDetail.toLayer((params, ctx) =>
  fromHttpApi(ctx, client.markets.detail({
    params, responseMode: "decoded-and-response",
  })).pipe(Effect.mapError(toMarketError)),
)`,
      },
    ],
  },
  {
    slug: "actions",
    title: "Actions and forms",
    summary: "Turn a form submission into a typed mutation, update the page while it runs, and handle failures per button.",
    group: "Guides",
    sections: [
      {
        id: "define-an-action",
        title: "Share the form contract",
        body: "The playground’s editor accepts a title and returns the updated project. Define the fields, success value, and domain error once. `Project` and `ChangeRefused` are schemas from the example’s domain. The contract also provides a browser `run` function that can submit to a matching server binding.",
        file: "examples/playground/src/app/projects/routes.ts · contract",
        code: `import { Schema } from "effect"
import { FormAction } from "effect-router"
import { ChangeRefused, Project } from "./domain"

export const renameForm = FormAction.define({
  input: Schema.Struct({ title: Schema.Trimmed.check(Schema.isNonEmpty()) }),
  success: Project,
  error: ChangeRefused,
})`,
      },
      {
        id: "attach-an-action",
        title: "Attach the contract to a route",
        body: "Spread the contract into the editor’s rename action. The default `run` function posts to the action URL and decodes the result. The playground overrides `run` with its existing `ProjectApi` client so the standalone demo can also run with its mock backend. An app using the contract’s HTTP transport can omit that override. The `projects` tag marks cached lists affected by the rename.",
        file: "Project editor route option",
        code: `actions: ({ action }) => ({
  rename: action({
    ...renameForm,
    optimistic: ({ data, input }) => ({ ...data, title: input.title }),
    run: ({ params, input }) =>
      Effect.flatMap(ProjectApi, (api) => api.rename(params.id, input.title)),
    invalidates: () => ["projects"],
  }),
})`,
      },
      {
        id: "submit-a-form",
        title: "Connect a submit button",
        body: "A form with no action URL submits to the current editor address. The button’s `intent` value selects the action, and the input name matches the schema field. With the web router mounted, submission runs the action without adding a browser history entry. The optimistic update makes the new title visible while the request runs and rolls it back on failure.",
        file: "Rendered form",
        code: `<form method="post">
  <label for="title">Project title</label>
  <input id="title" name="title" value="Atlas" required>
  <button type="submit" name="intent" value="rename">Save title</button>
</form>`,
      },
      {
        id: "bind-native-post",
        title: "Handle a native POST on the server",
        body: "Bind the same contract to the route and intent. The dispatcher runs the matched branch’s guards, decodes the fields, and passes typed input to the writer. A successful native submission redirects with HTTP 303. Invalid input returns a 422 page where readers can edit the fields named in `fields`. The contract’s JavaScript transport receives an encoded result or domain error.",
        file: "examples/playground/src/entry.server.ts · POST handler",
        code: `import { Effect } from "effect"
import { ServerActions } from "effect-router/server"
import { ProjectApi } from "./app/api"
import { app } from "./app/app"
import { projectEdit, renameForm } from "./app/projects/routes"
import { servicesForRequest } from "./app/services.server"

const rename = ServerActions.bind(projectEdit, "rename", renameForm,
  ({ params, input }) =>
    Effect.flatMap(ProjectApi, (api) => api.rename(params.id, input.title)),
  { fields: ["title"] },
)
const dispatch = ServerActions.handler(app.tree, [rename])

export function handleRequest(request: Request) {
  if (request.method !== "POST") return undefined
  return Effect.runPromise(dispatch(request).pipe(Effect.provide(servicesForRequest(request))), {
    signal: request.signal,
  })
}`,
      },
      {
        id: "track-the-button",
        title: "Track the submitting button",
        body: "The router adds `aria-busy` to a pending submitter. For custom messages, subscribe with `tools.submitState` from a template ref. This follows that button even if another form on the page submits the same intent. The failed state also supplies a `retry` callback.",
        file: "Button template",
        code: `ui.el("button", {
  type: "submit",
  name: "intent",
  value: "rename",
  ref: (button, tools) => tools.submitState(button, (state) => {
    button.textContent = state._tag === "Pending" ? "Saving…" : "Save title"
  }),
}, "Save title")`,
      },
      {
        id: "call-from-code",
        title: "Call the same action from code",
        body: "Pass the route, its intent, a target address, and the raw form fields to the running app. Here `atlasId` is the playground’s typed project ID. The promise resolves with the action result. Keep intent names unique along each layout-to-page branch so a form can select one action unambiguously.",
        file: "Browser action",
        code: `await running.act(
  projectEdit,
  "rename",
  app.href(projectEdit, { id: atlasId }),
  { title: "Atlas field notes" },
)`,
      },
    ],
  },
  {
    slug: "server-rendering",
    title: "Server rendering",
    summary: "Render a direct request with the same route tree, then let the browser adopt the result and handle future links.",
    group: "Guides",
    sections: [
      {
        id: "make-data-serializable",
        title: "Give the first page a query",
        body: "Each matched level needs server-compatible views and a public data contract. A query supplies the contract, and a route without a loader already has one. To adapt the quick start, add `Query` to the `effect-router` import and `Schema` to the `effect` import, then replace the home route with the definition below. The success schema describes the data sent to the browser, including fields the view does not display.",
        file: "app.ts",
        code: `const Greeting = Query.define("hello/Greeting", {
  args: {},
  success: Schema.String,
  fetch: () => Effect.succeed("Hello, router!"),
})

const home = Route.define({
  id: "home",
  load: () => Route.query(Greeting, {}),
})`,
      },
      {
        id: "public-effect-loader",
        title: "Render an Effect loader",
        body: "You can also keep a plain Effect loader. Set `ssr: true` and declare `dataSchema` to send the encoded result to the browser. Use `errorSchema` for public failures. A data schema alone allows cache sharing without opting into SSR. A redacted codec or a missing contract at any level leaves the whole branch for the browser to load. Guards still run on the server, and a redirect from a guard or server loader returns HTTP 302.",
        file: "app.ts",
        code: `const home = Route.define({
  id: "home",
  ssr: true,
  dataSchema: Schema.String,
  load: () => Effect.succeed("Hello, router!"),
})`,
      },
      {
        id: "mark-the-document",
        title: "Mark the document shell",
        body: "Replace the quick start’s body with this marked shell. The first comment receives the server-rendered view. The second receives hydration data and any stream support. Each marker must occur exactly once, in this order. The async client entry can start while secondary resources are still arriving.",
        file: "index.html",
        code: `<body>
  <main id="view" tabindex="-1"><!--router-view--></main>
  <script type="module" async src="/src/entry.client.ts"></script>
  <!--router-tail-->
</body>`,
      },
      {
        id: "handle-a-request",
        title: "Return a standard Response",
        body: "Build a handler from the web app and provide the marked document, a session and the renderer that writes its views (the router's templates). This greeting is public, so an anonymous session is sufficient. For a signed-in app, provide the request’s identity and data services through `requestLayer`. That layer stays alive while the response streams.",
        file: "src/entry.server.ts",
        code: `import { Effect, Layer } from "effect"
import { Session } from "effect-router"
import * as Templates from "effect-router/renderer/template"
import { DocumentShell, ServerRouter } from "effect-router/server"
import { app } from "./app"

const handle = ServerRouter.handler(app, {})

export function render(request: Request, template: string) {
  const services = Layer.mergeAll(Session.anonymous, DocumentShell.layer(template), Templates.layer)
  return Effect.runPromise(handle(request).pipe(Effect.provide(services)))
}`,
      },
      {
        id: "hydrate-the-client",
        title: "Adopt the first screen",
        body: "Enable hydration in the browser entry so the router reads the server payload and can reuse eligible query results. Open the page with JavaScript disabled to inspect the initial heading, then enable it to exercise client navigation.",
        file: "src/entry.client.ts",
        code: `import { start } from "effect-router/web"
import { app } from "./app"

await start(app, { root: "#view", hydrate: true })`,
      },
      {
        id: "serve-locally",
        title: "Run the SSR development server",
        body: "From the checkout root, run this command and visit `http://localhost:5174/`. The Vite integration loads the server entry for document requests and transforms the browser modules. Inspect the response body to see the heading before hydration.",
        file: "Terminal",
        code: `node --input-type=module -e 'import { startSsr } from "effect-router/vite"; await startSsr({ root: "hello-router", port: 5174 })'`,
      },
    ],
  },
  {
    slug: "api-reference",
    title: "API reference",
    summary: "Find the public import that owns a route, page, HTTP response, or lower-level adapter.",
    group: "Reference",
    sections: [
      {
        id: "install-the-package",
        title: "Install this checkout in another project",
        body: "Run the first command in the checkout root to build an installable tarball. Run the second in the consuming project, replacing the example path with the tarball’s location. The router uses the consumer’s installation of Effect.",
        file: "Terminal",
        code: `npm pack --workspace effect-router
npm install "effect@^4.2.0" /path/to/checkout/effect-router-0.1.0.tgz`,
      },
      {
        id: "core",
        title: "Routes and queries",
        body: "`Route.define` declares a route and `Route.tree` maps route values to paths. Use `Router.Service` to make a typed service for the tree. `Query.define` declares a reusable read and `Route.query` associates it with a loader or resource. `Session.anonymous` supplies a public app’s session identity.",
        file: "effect-router",
        code: `import { Query, Route, Router, Session } from "effect-router"
import type { DataOf, ParamsOf, SearchOf } from "effect-router"`,
      },
      {
        id: "web",
        title: "Web pages and mounting",
        body: "`WebRouter.define` pairs a router with one page for each route ID. Use `Page.template` to render a route’s ready data, `Page.screen` for other screen states, and `Page.lazy` to load a view module on demand. `start` returns a Promise-based handle. Use `WebRouter.layer` with `WebRouter.platform` to compose the mount into an Effect application.",
        file: "effect-router/web",
        code: `import { Motion, Page, start, WebRouter } from "effect-router/web"`,
      },
      {
        id: "server",
        title: "HTTP rendering",
        body: "`ServerRouter.handler` turns a web app into an Effect that handles a standard Request. `DocumentShell.layer` validates a marked HTML document. The handler defaults to 404 for an unknown route, 400 for an invalid address, and 500 for a failed load. Its `status` option can map a typed failure to a more specific status.",
        file: "effect-router/server",
        code: `import { DocumentShell, ServerRouter } from "effect-router/server"`,
      },
      {
        id: "http-contracts",
        title: "Query endpoints and server actions",
        body: "Use `Query.endpoint` to give one query a same-origin path and a browser fetcher. `queryRoute(endpoint)` registers it on Effect’s HttpRouter. Export `handleRequest` and `dispose` from `mount` beside your server render function. For writes, `FormAction.define` shares input, success, and error schemas. `ServerActions.bind` pairs the contract with a route, intent, and writer. `ServerActions.handler(tree, bindings)` dispatches POST requests to those writers. The browser transport reports connection and response-format failures as `FormRequestError`.",
        file: "HTTP contract imports",
        code: `import { FormAction, FormRequestError, Query } from "effect-router"
import { ServerActions } from "effect-router/server"
import { mount, queryRoute } from "effect-router/server/http"`,
      },
      {
        id: "renderers",
        title: "Custom renderers and navigation",
        body: "`effect-router/renderer` exposes the view renderer contract, the `ViewRenderer` service. The bundled template implementation is available from `effect-router/renderer/template` as `layer`: `WebRouter.platform` gives it unless its `views` option names another, and a server provides it beside its `DocumentShell`. Use `effect-router/navigation` for browser and in-memory history, `effect-router/advanced` for the store and router services, and `effect-router/web/advanced` for the lower-level outlet and web adapters.",
        file: "Adapter imports",
        code: `import { ViewRenderer } from "effect-router/renderer"
import { Store } from "effect-router/advanced"
import { layerMemory } from "effect-router/navigation"`,
      },
      {
        id: "development",
        title: "Vite development server",
        body: "`startSsr({ root, port })` runs Vite middleware and delegates document requests to the named project’s `src/entry.server.ts`. It resolves to the actual port and a `close` function. The integration uses Vite 8.",
        file: "effect-router/vite",
        code: `import { startSsr } from "effect-router/vite"`,
      },
    ],
  },
]
